//! 3D scene graph (`Node3D`, `Group3D`), `NodeContent` extension trait, `Stage`, and layout helpers.

use std::any::Any;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Weak};

use parking_lot::RwLock;

use crate::beats::BeatGrid;
use crate::camera3d::Camera3D;
use crate::canvas::Canvas2D;
use crate::looks::{Look, ToneMapMode};
use crate::math::{Color, Mat4, SpringConfig, Vec3};
use crate::reactive::{ActBuilder, Action, AnyProp, Prop, action_all, action_chain, compile_act};
use crate::soundtrack::SoundtrackHandle;
use crate::units::Tween;

static NEXT_NODE_UID: AtomicU64 = AtomicU64::new(1);

/// GPU pipeline specialization for a [`NodeContent`] implementation.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum SpecialGpuKind {
    Group,
    StandardQuad,
    LiquidGlass,
    DitherWave,
    LightRibbon,
}

/// Optional physical glass material parameters for `SpatialGlassLook`.
#[derive(Clone, Debug, PartialEq)]
pub struct GlassOptions {
    pub enabled: bool,
    pub ior: f32,
    pub roughness: f32,
    pub rim_specular: f32,
}

impl Default for GlassOptions {
    fn default() -> Self {
        Self {
            enabled: false,
            ior: 1.12,
            roughness: 0.35,
            rim_specular: 0.65,
        }
    }
}

/// Optional perspective-locked 3D OLED RGB subpixel phosphor matrix settings.
#[derive(Clone, Debug, PartialEq)]
pub struct OledOptions {
    pub enabled: bool,
    pub intensity: f32,
    pub pitch: f32,
}

impl Default for OledOptions {
    fn default() -> Self {
        Self {
            enabled: false,
            intensity: 0.78,
            pitch: 3.0,
        }
    }
}

impl OledOptions {
    /// Creates an enabled OLED subpixel overlay with the given modulation `intensity` and `pitch`.
    pub const fn new(intensity: f32, pitch: f32) -> Self {
        Self {
            enabled: true,
            intensity,
            pitch,
        }
    }
}

/// Studio floor grid and analytical shadow catcher configuration.
#[derive(Clone, Debug, PartialEq)]
pub struct StudioFloorOptions {
    pub y: f32,
    pub grid_spacing: f32,
    pub fade_radius: f32,
    pub shadow_opacity: f32,
    pub color: Option<Color>,
    pub grid_color: Option<Color>,
}

impl Default for StudioFloorOptions {
    fn default() -> Self {
        Self {
            y: -320.0,
            grid_spacing: 120.0,
            fade_radius: 2400.0,
            shadow_opacity: 0.34,
            color: None,
            grid_color: None,
        }
    }
}

/// Symmetric logical surface padding `(x, y)` added around a rasterized node & 3D quad
/// so soft drop shadows and glows never clip at the surface perimeter while preserving
/// logical `node.width`/`node.height` for layout helpers (`row`/`stack`/`align_to`) and
/// analytical `StudioFloor` shadow casters.
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct SurfaceBleed {
    pub x: f32,
    pub y: f32,
}

impl SurfaceBleed {
    pub const ZERO: Self = Self { x: 0.0, y: 0.0 };

    #[inline]
    pub const fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }

    #[inline]
    pub fn is_zero(self) -> bool {
        self.x <= 0.0 && self.y <= 0.0
    }

    #[inline]
    pub fn horizontal(self) -> f32 {
        self.x.max(0.0) * 2.0
    }

    #[inline]
    pub fn vertical(self) -> f32 {
        self.y.max(0.0) * 2.0
    }
}

/// Pluggable rendering & GPU-packing payload attached to a [`Node3D`].
pub trait NodeContent: Send + Sync + Any {
    fn kind_name(&self) -> &'static str;

    fn special_gpu(&self) -> SpecialGpuKind {
        SpecialGpuKind::StandardQuad
    }

    /// Optional extra symmetric logical margin around the rasterized surface & 3D quad
    /// for unclipped drop shadows and glows.
    fn surface_bleed(&self, _node: &Node3D, _t: f64, _use_live: bool) -> SurfaceBleed {
        SurfaceBleed::ZERO
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        Vec::new()
    }

    /// Returns a content cache key, or `None` to re-rasterize every frame.
    fn dirty_hash(&self, _node: &Node3D, _t: f64, _use_live: bool) -> Option<u64> {
        Some(0)
    }

    fn render_surface(&self, _node: &Node3D, _canvas: &mut Canvas2D, _t: f64, _use_live: bool) {}

    /// Optional zero-copy straight-RGBA pixel upload (e.g. `VideoPlate` when unrounded/unbordered).
    fn direct_rgba(&self, _node: &Node3D, _t: f64, _use_live: bool) -> Option<(u32, u32, Vec<u8>)> {
        None
    }

    fn dither_face_hashes(&self, _node: &Node3D, _t: f64, _use_live: bool) -> Option<(u64, u64)> {
        None
    }

    fn render_dither_face(
        &self,
        _node: &Node3D,
        _is_after: bool,
        _canvas: &mut Canvas2D,
        _t: f64,
        _use_live: bool,
    ) {
    }

    #[allow(clippy::too_many_arguments)]
    fn pack_liquid_glass(
        &self,
        _node: &Node3D,
        _inv_vp: &Mat4,
        _vp: &Mat4,
        _inv_model: &Mat4,
        _model: &Mat4,
        _cam_pos: Vec3,
        _aspect: f32,
        _t: f64,
        _frame_idx: u32,
        _use_live: bool,
    ) -> Option<[f32; 96]> {
        None
    }

    #[allow(clippy::too_many_arguments)]
    fn pack_dither_wave(
        &self,
        _node: &Node3D,
        _mvp: &Mat4,
        _opacity: f32,
        _emissive_gain: f32,
        _t: f64,
        _frame_idx: u32,
        _use_live: bool,
    ) -> Option<[f32; 52]> {
        None
    }

    #[allow(clippy::too_many_arguments)]
    fn pack_light_ribbon(
        &self,
        _node: &Node3D,
        _mvp: &Mat4,
        _opacity: f32,
        _emissive_gain: f32,
        _t: f64,
        _frame_idx: u32,
        _use_live: bool,
    ) -> Option<[f32; 40]> {
        None
    }

    fn liquid_glass_depth(&self, _t: f64, _use_live: bool) -> f32 {
        0.0
    }

    fn as_any(&self) -> &dyn Any;
}

/// Empty transform-only content used by groups and `Stage::root`.
pub struct GroupContent;

impl NodeContent for GroupContent {
    fn kind_name(&self) -> &'static str {
        "group"
    }

    fn special_gpu(&self) -> SpecialGpuKind {
        SpecialGpuKind::Group
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

type DirtyHashFn = dyn Fn(&Node3D, f64, bool) -> Option<u64> + Send + Sync;

/// Procedural [`Canvas2D`] node content backed by a user closure.
pub struct CustomCanvasContent<F>
where
    F: Fn(&Node3D, &mut Canvas2D, f64) + Send + Sync + 'static,
{
    pub render_fn: Arc<F>,
    pub dirty_hash_fn: Option<Arc<DirtyHashFn>>,
}

impl<F> CustomCanvasContent<F>
where
    F: Fn(&Node3D, &mut Canvas2D, f64) + Send + Sync + 'static,
{
    pub fn new(render_fn: F) -> Self {
        Self {
            render_fn: Arc::new(render_fn),
            dirty_hash_fn: None,
        }
    }

    pub fn with_dirty_hash<H>(mut self, hash_fn: H) -> Self
    where
        H: Fn(&Node3D, f64, bool) -> Option<u64> + Send + Sync + 'static,
    {
        self.dirty_hash_fn = Some(Arc::new(hash_fn));
        self
    }
}

impl<F> NodeContent for CustomCanvasContent<F>
where
    F: Fn(&Node3D, &mut Canvas2D, f64) + Send + Sync + 'static,
{
    fn kind_name(&self) -> &'static str {
        "custom"
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        match &self.dirty_hash_fn {
            Some(f) => f(node, t, use_live),
            None => None,
        }
    }

    fn render_surface(&self, node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        (self.render_fn)(node, canvas, t);
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Grouped 3-axis reactive property proxy (`position`, `rotation`, camera `target`).
#[derive(Clone, Debug)]
pub struct Vec3Proxy {
    pub x: Prop<f64>,
    pub y: Prop<f64>,
    pub z: Prop<f64>,
}

impl Vec3Proxy {
    #[inline]
    pub fn new(x: Prop<f64>, y: Prop<f64>, z: Prop<f64>) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub fn value(&self) -> Vec3 {
        Vec3::new(
            self.x.value() as f32,
            self.y.value() as f32,
            self.z.value() as f32,
        )
    }

    #[inline]
    pub fn at(&self, t: f64) -> Vec3 {
        Vec3::new(
            self.x.at(t) as f32,
            self.y.at(t) as f32,
            self.z.at(t) as f32,
        )
    }

    pub fn to(&self, target: Vec3, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![
            self.x.to(target.x as f64, tw),
            self.y.to(target.y as f64, tw),
            self.z.to(target.z as f64, tw),
        ])
    }

    pub fn from_to(&self, from: Vec3, to: Vec3, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![
            self.x.from_to(from.x as f64, to.x as f64, tw),
            self.y.from_to(from.y as f64, to.y as f64, tw),
            self.z.from_to(from.z as f64, to.z as f64, tw),
        ])
    }

    pub fn snap(&self, value: Vec3) -> Action {
        self.to(value, Tween::instant())
    }

    pub fn set_initial(&self, value: Vec3) {
        self.x.set_initial(value.x as f64);
        self.y.set_initial(value.y as f64);
        self.z.set_initial(value.z as f64);
    }

    pub fn set_live(&self, value: Vec3) {
        self.x.set_live(value.x as f64);
        self.y.set_live(value.y as f64);
        self.z.set_live(value.z as f64);
    }

    pub fn spring_to(&self, target: Vec3, cfg: SpringConfig) {
        self.x.spring_to(target.x as f64, cfg);
        self.y.spring_to(target.y as f64, cfg);
        self.z.spring_to(target.z as f64, cfg);
    }
}

/// 3-axis reactive scale proxy supporting both uniform `f64` and non-uniform `Vec3` operations.
#[derive(Clone, Debug)]
pub struct ScaleProxy {
    pub x: Prop<f64>,
    pub y: Prop<f64>,
    pub z: Prop<f64>,
}

impl ScaleProxy {
    #[inline]
    pub fn new(x: Prop<f64>, y: Prop<f64>, z: Prop<f64>) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub fn value(&self) -> Vec3 {
        Vec3::new(
            self.x.value() as f32,
            self.y.value() as f32,
            self.z.value() as f32,
        )
    }

    #[inline]
    pub fn at(&self, t: f64) -> Vec3 {
        Vec3::new(
            self.x.at(t) as f32,
            self.y.at(t) as f32,
            self.z.at(t) as f32,
        )
    }

    pub fn to(&self, target: f64, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![
            self.x.to(target, tw),
            self.y.to(target, tw),
            self.z.to(target, tw),
        ])
    }

    pub fn from_to(&self, from: f64, to: f64, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![
            self.x.from_to(from, to, tw),
            self.y.from_to(from, to, tw),
            self.z.from_to(from, to, tw),
        ])
    }

    pub fn snap(&self, value: f64) -> Action {
        self.to(value, Tween::instant())
    }

    pub fn to_vec3(&self, target: Vec3, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![
            self.x.to(target.x as f64, tw),
            self.y.to(target.y as f64, tw),
            self.z.to(target.z as f64, tw),
        ])
    }

    pub fn from_to_vec3(&self, from: Vec3, to: Vec3, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        action_all(vec![
            self.x.from_to(from.x as f64, to.x as f64, tw),
            self.y.from_to(from.y as f64, to.y as f64, tw),
            self.z.from_to(from.z as f64, to.z as f64, tw),
        ])
    }

    pub fn snap_vec3(&self, value: Vec3) -> Action {
        self.to_vec3(value, Tween::instant())
    }

    pub fn set_initial(&self, value: f64) {
        self.x.set_initial(value);
        self.y.set_initial(value);
        self.z.set_initial(value);
    }

    pub fn set_initial_vec3(&self, value: Vec3) {
        self.x.set_initial(value.x as f64);
        self.y.set_initial(value.y as f64);
        self.z.set_initial(value.z as f64);
    }

    pub fn set_live(&self, value: f64) {
        self.x.set_live(value);
        self.y.set_live(value);
        self.z.set_live(value);
    }

    pub fn set_live_vec3(&self, value: Vec3) {
        self.x.set_live(value.x as f64);
        self.y.set_live(value.y as f64);
        self.z.set_live(value.z as f64);
    }

    pub fn spring_to(&self, target: f64, cfg: SpringConfig) {
        self.x.spring_to(target, cfg);
        self.y.spring_to(target, cfg);
        self.z.spring_to(target, cfg);
    }

    pub fn spring_to_vec3(&self, target: Vec3, cfg: SpringConfig) {
        self.x.spring_to(target.x as f64, cfg);
        self.y.spring_to(target.y as f64, cfg);
        self.z.spring_to(target.z as f64, cfg);
    }
}

/// Non-reactive rendering metadata stored on a [`Node3D`].
#[derive(Clone, Debug, PartialEq)]
pub struct NodeMeta {
    pub id: String,
    pub stylize: bool,
    pub glass: Option<GlassOptions>,
    pub oled: Option<OledOptions>,
    pub render_order: i32,
    pub cast_shadow: bool,
    pub dpr: f32,
}

struct NodeInner {
    uid: u64,
    content: Arc<dyn NodeContent>,
    meta: RwLock<NodeMeta>,
    parent: RwLock<Option<Weak<NodeInner>>>,
    children: RwLock<Vec<Node3D>>,
    // Mirror handles so `parent()` can reconstruct a full `Node3D` from `Weak<NodeInner>`.
    x: Prop<f64>,
    y: Prop<f64>,
    z: Prop<f64>,
    rot_x: Prop<f64>,
    rot_y: Prop<f64>,
    rot_z: Prop<f64>,
    scale_x: Prop<f64>,
    scale_y: Prop<f64>,
    scale_z: Prop<f64>,
    opacity: Prop<f64>,
    visible: Prop<bool>,
    emissive: Prop<f64>,
    bloom_boost: Prop<f64>,
    width: Prop<f64>,
    height: Prop<f64>,
}

/// Composable 3D scene-graph node handle with reactive `Prop<T>` transforms and world-matrix inheritance.
#[derive(Clone)]
pub struct Node3D {
    inner: Arc<NodeInner>,
    pub x: Prop<f64>,
    pub y: Prop<f64>,
    pub z: Prop<f64>,
    pub rot_x: Prop<f64>,
    pub rot_y: Prop<f64>,
    pub rot_z: Prop<f64>,
    pub scale_x: Prop<f64>,
    pub scale_y: Prop<f64>,
    pub scale_z: Prop<f64>,
    pub opacity: Prop<f64>,
    pub visible: Prop<bool>,
    pub emissive: Prop<f64>,
    pub bloom_boost: Prop<f64>,
    pub width: Prop<f64>,
    pub height: Prop<f64>,
    pub position: Vec3Proxy,
    pub rotation: Vec3Proxy,
    pub scale: ScaleProxy,
}

impl std::fmt::Debug for Node3D {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Node3D")
            .field("uid", &self.uid())
            .field("id", &self.node_id())
            .field("kind", &self.content().kind_name())
            .finish()
    }
}

impl Node3D {
    pub fn new(content: impl NodeContent + 'static) -> Self {
        let uid = NEXT_NODE_UID.fetch_add(1, Ordering::Relaxed);
        let x = Prop::new(0.0);
        let y = Prop::new(0.0);
        let z = Prop::new(0.0);
        let rot_x = Prop::new(0.0);
        let rot_y = Prop::new(0.0);
        let rot_z = Prop::new(0.0);
        let scale_x = Prop::new(1.0);
        let scale_y = Prop::new(1.0);
        let scale_z = Prop::new(1.0);
        let opacity = Prop::new(1.0);
        let visible = Prop::new(true);
        let emissive = Prop::new(0.0);
        let bloom_boost = Prop::new(0.0);
        let width = Prop::new(0.0);
        let height = Prop::new(0.0);

        let inner = Arc::new(NodeInner {
            uid,
            content: Arc::new(content),
            meta: RwLock::new(NodeMeta {
                id: format!("node-{uid}"),
                stylize: true,
                glass: None,
                oled: None,
                render_order: 0,
                cast_shadow: false,
                dpr: 2.0,
            }),
            parent: RwLock::new(None),
            children: RwLock::new(Vec::new()),
            x: x.clone(),
            y: y.clone(),
            z: z.clone(),
            rot_x: rot_x.clone(),
            rot_y: rot_y.clone(),
            rot_z: rot_z.clone(),
            scale_x: scale_x.clone(),
            scale_y: scale_y.clone(),
            scale_z: scale_z.clone(),
            opacity: opacity.clone(),
            visible: visible.clone(),
            emissive: emissive.clone(),
            bloom_boost: bloom_boost.clone(),
            width: width.clone(),
            height: height.clone(),
        });

        Self::from_inner(inner)
    }

    fn from_inner(inner: Arc<NodeInner>) -> Self {
        let position = Vec3Proxy::new(inner.x.clone(), inner.y.clone(), inner.z.clone());
        let rotation = Vec3Proxy::new(
            inner.rot_x.clone(),
            inner.rot_y.clone(),
            inner.rot_z.clone(),
        );
        let scale = ScaleProxy::new(
            inner.scale_x.clone(),
            inner.scale_y.clone(),
            inner.scale_z.clone(),
        );
        Self {
            x: inner.x.clone(),
            y: inner.y.clone(),
            z: inner.z.clone(),
            rot_x: inner.rot_x.clone(),
            rot_y: inner.rot_y.clone(),
            rot_z: inner.rot_z.clone(),
            scale_x: inner.scale_x.clone(),
            scale_y: inner.scale_y.clone(),
            scale_z: inner.scale_z.clone(),
            opacity: inner.opacity.clone(),
            visible: inner.visible.clone(),
            emissive: inner.emissive.clone(),
            bloom_boost: inner.bloom_boost.clone(),
            width: inner.width.clone(),
            height: inner.height.clone(),
            position,
            rotation,
            scale,
            inner,
        }
    }

    /// Creates an empty transform group node.
    pub fn group() -> Self {
        Self::new(GroupContent)
    }

    /// Creates a procedural [`Canvas2D`] node with initial dimensions `(width, height)`.
    pub fn custom<F>(width: f64, height: f64, render_fn: F) -> Self
    where
        F: Fn(&mut Canvas2D, f64) + Send + Sync + 'static,
    {
        let content = CustomCanvasContent::new(move |_node, canvas, t| render_fn(canvas, t));
        Self::new(content).size(width, height)
    }

    // --- Fluent builder methods ---

    pub fn id(self, id: impl Into<String>) -> Self {
        self.inner.meta.write().id = id.into();
        self
    }

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        self.x.set_initial(x);
        self.y.set_initial(y);
        self.z.set_initial(z);
        self
    }

    pub fn at_xyz(self, x: f64, y: f64, z: f64) -> Self {
        self.pos(x, y, z)
    }

    pub fn x(self, x: f64) -> Self {
        self.x.set_initial(x);
        self
    }

    pub fn y(self, y: f64) -> Self {
        self.y.set_initial(y);
        self
    }

    pub fn z(self, z: f64) -> Self {
        self.z.set_initial(z);
        self
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        self.rot_x.set_initial(rx);
        self.rot_y.set_initial(ry);
        self.rot_z.set_initial(rz);
        self
    }

    pub fn rot_x(self, rx: f64) -> Self {
        self.rot_x.set_initial(rx);
        self
    }

    pub fn rot_y(self, ry: f64) -> Self {
        self.rot_y.set_initial(ry);
        self
    }

    pub fn rot_z(self, rz: f64) -> Self {
        self.rot_z.set_initial(rz);
        self
    }

    pub fn uniform_scale(self, s: f64) -> Self {
        self.scale.set_initial(s);
        self
    }

    pub fn scale_xyz(self, sx: f64, sy: f64, sz: f64) -> Self {
        self.scale_x.set_initial(sx);
        self.scale_y.set_initial(sy);
        self.scale_z.set_initial(sz);
        self
    }

    pub fn size(self, width: f64, height: f64) -> Self {
        self.width.set_initial(width);
        self.height.set_initial(height);
        self
    }

    pub fn opacity(self, opacity: f64) -> Self {
        self.opacity.set_initial(opacity);
        self
    }

    pub fn visible(self, visible: bool) -> Self {
        self.visible.set_initial(visible);
        self
    }

    pub fn hidden(self) -> Self {
        self.visible.set_initial(false);
        self.opacity.set_initial(0.0);
        self
    }

    pub fn emissive(self, emissive: f64) -> Self {
        self.emissive.set_initial(emissive);
        self
    }

    pub fn bloom_boost(self, boost: f64) -> Self {
        self.bloom_boost.set_initial(boost);
        self
    }

    pub fn render_order(self, order: i32) -> Self {
        self.inner.meta.write().render_order = order;
        self
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        self.inner.meta.write().cast_shadow = cast;
        self
    }

    pub fn dpr(self, dpr: f32) -> Self {
        self.inner.meta.write().dpr = dpr;
        self
    }

    pub fn stylize(self, stylize: bool) -> Self {
        self.inner.meta.write().stylize = stylize;
        self
    }

    pub fn glass(self, opts: GlassOptions) -> Self {
        self.inner.meta.write().glass = Some(opts);
        self
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        self.inner.meta.write().oled = Some(OledOptions::new(intensity, pitch));
        self
    }

    pub fn oled_opts(self, opts: OledOptions) -> Self {
        self.inner.meta.write().oled = Some(opts);
        self
    }

    // --- Convenience animation actions ---

    pub fn show(&self) -> Action {
        action_all(vec![self.visible.snap(true), self.opacity.snap(1.0)])
    }

    pub fn hide(&self) -> Action {
        action_all(vec![self.visible.snap(false), self.opacity.snap(0.0)])
    }

    pub fn fade_in(&self, tween: impl Into<Tween>) -> Action {
        action_all(vec![
            self.visible.snap(true),
            self.opacity.to(1.0, tween),
        ])
    }

    pub fn fade_out(&self, tween: impl Into<Tween>) -> Action {
        action_chain(vec![
            self.opacity.to(0.0, tween),
            self.visible.snap(false),
        ])
    }

    // --- Hierarchy ---

    /// Attaches `child` to this node, panicking on self-parenting or cycles.
    pub fn add(&self, child: &Node3D) {
        let self_uid = self.uid();
        let child_uid = child.uid();
        if self_uid == child_uid {
            panic!(
                "Cannot add Node3D \"{}\" as a child of itself.",
                child.node_id()
            );
        }

        // Walk ancestors before taking any write locks to avoid lock-order deadlocks.
        let mut cursor = self.inner.parent.read().as_ref().and_then(Weak::upgrade);
        while let Some(ancestor) = cursor {
            if ancestor.uid == child_uid {
                panic!(
                    "Cycle detected: cannot add ancestor \"{}\" to \"{}\".",
                    child.node_id(),
                    self.node_id()
                );
            }
            cursor = ancestor.parent.read().as_ref().and_then(Weak::upgrade);
        }

        let old_parent = child.inner.parent.read().as_ref().and_then(Weak::upgrade);
        if let Some(prev) = old_parent {
            prev.children.write().retain(|c| c.uid() != child_uid);
        }

        *child.inner.parent.write() = Some(Arc::downgrade(&self.inner));
        self.inner.children.write().push(child.clone());
    }

    pub fn add_all(&self, children: &[Node3D]) {
        for child in children {
            self.add(child);
        }
    }

    pub fn remove(&self, child: &Node3D) {
        let child_uid = child.uid();
        let mut children = self.inner.children.write();
        if let Some(pos) = children.iter().position(|c| c.uid() == child_uid) {
            children.remove(pos);
            drop(children);
            *child.inner.parent.write() = None;
        }
    }

    pub fn children(&self) -> Vec<Node3D> {
        self.inner.children.read().clone()
    }

    pub fn parent(&self) -> Option<Node3D> {
        self.inner
            .parent
            .read()
            .as_ref()
            .and_then(Weak::upgrade)
            .map(Self::from_inner)
    }

    #[inline]
    pub fn uid(&self) -> u64 {
        self.inner.uid
    }

    pub fn node_id(&self) -> String {
        self.inner.meta.read().id.clone()
    }

    #[inline]
    pub fn content(&self) -> Arc<dyn NodeContent> {
        Arc::clone(&self.inner.content)
    }

    pub fn meta(&self) -> NodeMeta {
        self.inner.meta.read().clone()
    }

    pub fn stylize_enabled(&self) -> bool {
        self.inner.meta.read().stylize
    }

    pub fn glass_opts(&self) -> Option<GlassOptions> {
        self.inner.meta.read().glass.clone()
    }

    pub fn oled_config(&self) -> Option<OledOptions> {
        self.inner.meta.read().oled.clone()
    }

    pub fn render_order_value(&self) -> i32 {
        self.inner.meta.read().render_order
    }

    pub fn casts_shadow(&self) -> bool {
        self.inner.meta.read().cast_shadow
    }

    pub fn dpr_value(&self) -> f32 {
        self.inner.meta.read().dpr
    }

    // --- Transforms & property evaluation ---

    pub fn local_matrix(&self, t: Option<f64>) -> Mat4 {
        let eval = |p: &Prop<f64>| match t {
            Some(time) => p.at(time) as f32,
            None => p.value() as f32,
        };
        Mat4::from_trs(
            Vec3::new(eval(&self.x), eval(&self.y), eval(&self.z)),
            Vec3::new(eval(&self.rot_x), eval(&self.rot_y), eval(&self.rot_z)),
            Vec3::new(
                eval(&self.scale_x),
                eval(&self.scale_y),
                eval(&self.scale_z),
            ),
        )
    }

    pub fn world_matrix(&self, t: Option<f64>) -> Mat4 {
        let local = self.local_matrix(t);
        match self.parent() {
            Some(parent) => parent.world_matrix(t).multiply(&local),
            None => local,
        }
    }

    pub fn world_position(&self, t: Option<f64>) -> Vec3 {
        let m = self.world_matrix(t).0;
        Vec3::new(m[12], m[13], m[14])
    }

    pub fn world_opacity(&self, t: Option<f64>) -> f32 {
        let local = match t {
            Some(time) => self.opacity.at(time),
            None => self.opacity.value(),
        }
        .clamp(0.0, 1.0) as f32;
        match self.parent() {
            Some(parent) => parent.world_opacity(t) * local,
            None => local,
        }
    }

    pub fn world_visible(&self, t: Option<f64>) -> bool {
        let local = match t {
            Some(time) => self.visible.at(time),
            None => self.visible.value(),
        };
        if !local {
            return false;
        }
        match self.parent() {
            Some(parent) => parent.world_visible(t),
            None => true,
        }
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        let mut props: Vec<Arc<dyn AnyProp>> = Vec::with_capacity(15);
        props.push(Arc::new(self.x.clone()));
        props.push(Arc::new(self.y.clone()));
        props.push(Arc::new(self.z.clone()));
        props.push(Arc::new(self.rot_x.clone()));
        props.push(Arc::new(self.rot_y.clone()));
        props.push(Arc::new(self.rot_z.clone()));
        props.push(Arc::new(self.scale_x.clone()));
        props.push(Arc::new(self.scale_y.clone()));
        props.push(Arc::new(self.scale_z.clone()));
        props.push(Arc::new(self.opacity.clone()));
        props.push(Arc::new(self.visible.clone()));
        props.push(Arc::new(self.emissive.clone()));
        props.push(Arc::new(self.bloom_boost.clone()));
        props.push(Arc::new(self.width.clone()));
        props.push(Arc::new(self.height.clone()));
        props.extend(self.inner.content.extra_props());
        props
    }
}

/// Alias matching TypeScript `Group3D`.
pub type Group3D = Node3D;

/// Conversion trait allowing typed node/block handles to be added directly to a [`Stage`].
pub trait IntoNode {
    fn into_node(self) -> Node3D;
}

impl IntoNode for Node3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self
    }
}

impl IntoNode for &Node3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.clone()
    }
}

/// Root reactive 3D scene graph supporting deterministic `seek(t)` and live `step_live(dt)`.
pub struct Stage {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    explicit_duration: Option<f64>,
    compiled_end: f64,
    current_time_bits: AtomicU64,
    pub background: Prop<Color>,
    pub camera: Camera3D,
    pub root: Node3D,
    pub look: Option<Look>,
    pub floor: Option<StudioFloorOptions>,
    pub tone_map: ToneMapMode,
    /// Normalized `[0..1]` pointer signals (excluded from `seek(t)` so live interaction persists).
    pub pointer_x: Prop<f64>,
    pub pointer_y: Prop<f64>,
    pub pointer_active: Prop<bool>,
    /// Normalized `[0..1]` scroll progress signal (excluded from `seek(t)` so live scrolling persists).
    pub scroll: Prop<f64>,
    soundtrack: Option<SoundtrackHandle>,
}

impl Default for Stage {
    fn default() -> Self {
        Self::new()
    }
}

impl Stage {
    pub fn new() -> Self {
        Self {
            width: 1920,
            height: 1080,
            fps: 60.0,
            explicit_duration: None,
            compiled_end: 0.0,
            current_time_bits: AtomicU64::new(0.0_f64.to_bits()),
            background: Prop::new(Color::from_hex("#09090b")),
            camera: Camera3D::new(),
            root: Node3D::group().id("stage-root"),
            look: None,
            floor: None,
            tone_map: ToneMapMode::Agx,
            pointer_x: Prop::new(0.5),
            pointer_y: Prop::new(0.5),
            pointer_active: Prop::new(false),
            scroll: Prop::new(0.0),
            soundtrack: None,
        }
    }

    pub fn size(mut self, width: u32, height: u32) -> Self {
        self.set_size(width, height);
        self
    }

    pub fn set_size(&mut self, width: u32, height: u32) -> &mut Self {
        if width > 0 {
            self.width = width;
        }
        if height > 0 {
            self.height = height;
        }
        self
    }

    pub fn fps(mut self, fps: f64) -> Self {
        if fps.is_finite() && fps > 0.0 {
            self.fps = fps;
        }
        self
    }

    pub fn duration_sec(mut self, secs: f64) -> Self {
        self.explicit_duration = Some(secs.max(0.0));
        self
    }

    pub fn bg(self, color: impl Into<Color>) -> Self {
        self.background.set_initial(color.into());
        self
    }

    pub fn set_look(mut self, look: impl Into<Look>) -> Self {
        self.look = Some(look.into());
        self
    }

    pub fn floor(mut self, opts: StudioFloorOptions) -> Self {
        self.floor = Some(opts);
        self
    }

    pub fn tone_map(mut self, mode: ToneMapMode) -> Self {
        self.tone_map = mode;
        self
    }

    pub fn beats(&self, bpm: f64) -> BeatGrid {
        BeatGrid::new(bpm)
    }

    pub fn use_soundtrack(&mut self, track: Option<SoundtrackHandle>) -> &mut Self {
        self.soundtrack = track;
        self
    }

    pub fn soundtrack(&self) -> Option<SoundtrackHandle> {
        self.soundtrack.clone()
    }

    /// Attaches a node or block handle to `root` and returns the typed handle back.
    pub fn add<T: IntoNode + Clone>(&mut self, item: T) -> T {
        let node = item.clone().into_node();
        self.root.add(&node);
        item
    }

    pub fn add_node(&mut self, node: &Node3D) -> &mut Self {
        self.root.add(node);
        self
    }

    pub fn remove_node(&mut self, node: &Node3D) -> &mut Self {
        self.root.remove(node);
        self
    }

    /// Depth-first pre-order traversal of the scene graph starting at `root`.
    pub fn traverse(&self) -> Vec<Node3D> {
        fn walk(node: &Node3D, out: &mut Vec<Node3D>) {
            out.push(node.clone());
            for child in node.children() {
                walk(&child, out);
            }
        }
        let mut out = Vec::new();
        walk(&self.root, &mut out);
        out
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        let mut props: Vec<Arc<dyn AnyProp>> = Vec::new();
        props.push(Arc::new(self.background.clone()));
        props.extend(self.camera.all_props());
        if let Some(look) = &self.look {
            props.extend(look.all_props());
        }
        for node in self.traverse() {
            props.extend(node.all_props());
        }
        props
    }

    pub fn act<F: FnOnce(&mut ActBuilder)>(&mut self, f: F) -> &mut Self {
        let end = compile_act(f, 0.0);
        if end > self.compiled_end {
            self.compiled_end = end;
        }
        self
    }

    /// Evaluates every reactive property deterministically at `t` seconds (clears live overrides).
    pub fn seek(&self, t: f64) {
        self.current_time_bits.store(t.to_bits(), Ordering::Relaxed);
        for prop in self.all_props() {
            prop.seek(t);
        }
    }

    /// Advances timeline read cursors without clearing active live overrides/springs.
    pub fn advance_time(&self, t: f64) {
        self.current_time_bits.store(t.to_bits(), Ordering::Relaxed);
        for prop in self.all_props() {
            prop.set_time(t);
        }
    }

    /// Steps all live analytical springs by `dt` seconds without mutating timeline tracks.
    pub fn step_live(&self, dt: f64) {
        for prop in self.all_props() {
            prop.step_live(dt);
        }
        self.pointer_x.step_live(dt);
        self.pointer_y.step_live(dt);
        self.pointer_active.step_live(dt);
        self.scroll.step_live(dt);
    }

    /// Clears live overrides across all props, returning cleanly to deterministic timeline values.
    pub fn reset_live(&self) {
        for prop in self.all_props() {
            prop.reset_live();
        }
        self.pointer_x.reset_live();
        self.pointer_y.reset_live();
        self.pointer_active.reset_live();
        self.scroll.reset_live();
    }

    pub fn has_active_live_springs(&self) -> bool {
        self.all_props().iter().any(|p| p.has_active_live_spring())
            || self.pointer_x.has_active_live_spring()
            || self.pointer_y.has_active_live_spring()
            || self.scroll.has_active_live_spring()
    }

    pub fn duration(&self) -> f64 {
        self.explicit_duration
            .unwrap_or_else(|| self.compiled_duration().max(0.0))
    }

    pub fn compiled_duration(&self) -> f64 {
        let mut max_end = self.compiled_end;
        for prop in self.all_props() {
            let end = prop.compiled_end();
            if end > max_end {
                max_end = end;
            }
        }
        max_end
    }

    #[inline]
    pub fn current_time(&self) -> f64 {
        f64::from_bits(self.current_time_bits.load(Ordering::Relaxed))
    }
}

// --- Built-in layout helpers ---

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum LayoutAlign {
    Start,
    Center,
    End,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum AlignAnchor {
    Left,
    Right,
    Top,
    Bottom,
    Center,
    Front,
    Back,
}

/// Lays out `nodes` horizontally centered around `(x, y)` with uniform `gap`.
pub fn row(nodes: &[Node3D], gap: f64, align: LayoutAlign, x: f64, y: f64, z: Option<f64>) {
    if nodes.is_empty() {
        return;
    }
    let widths: Vec<f64> = nodes.iter().map(|n| n.width.initial()).collect();
    let heights: Vec<f64> = nodes.iter().map(|n| n.height.initial()).collect();
    let total_w: f64 = widths.iter().sum::<f64>() + gap * (nodes.len().saturating_sub(1) as f64);
    let max_h = heights.iter().copied().fold(0.0_f64, f64::max);

    let mut cursor_x = x - total_w * 0.5;
    for (i, node) in nodes.iter().enumerate() {
        let w = widths[i];
        let h = heights[i];
        node.x.set_initial(cursor_x + w * 0.5);
        match align {
            LayoutAlign::Start => node.y.set_initial(y + (max_h - h) * 0.5),
            LayoutAlign::End => node.y.set_initial(y - (max_h - h) * 0.5),
            LayoutAlign::Center => node.y.set_initial(y),
        }
        if let Some(zv) = z {
            node.z.set_initial(zv);
        }
        cursor_x += w + gap;
    }
}

/// Lays out `nodes` vertically (top-to-bottom in +Y-up coordinates) centered around `(x, y)`.
pub fn stack(nodes: &[Node3D], gap: f64, align: LayoutAlign, x: f64, y: f64, z: Option<f64>) {
    if nodes.is_empty() {
        return;
    }
    let widths: Vec<f64> = nodes.iter().map(|n| n.width.initial()).collect();
    let heights: Vec<f64> = nodes.iter().map(|n| n.height.initial()).collect();
    let total_h: f64 = heights.iter().sum::<f64>() + gap * (nodes.len().saturating_sub(1) as f64);
    let max_w = widths.iter().copied().fold(0.0_f64, f64::max);

    let mut cursor_y = y + total_h * 0.5;
    for (i, node) in nodes.iter().enumerate() {
        let w = widths[i];
        let h = heights[i];
        node.y.set_initial(cursor_y - h * 0.5);
        match align {
            LayoutAlign::Start => node.x.set_initial(x - (max_w - w) * 0.5),
            LayoutAlign::End => node.x.set_initial(x + (max_w - w) * 0.5),
            LayoutAlign::Center => node.x.set_initial(x),
        }
        if let Some(zv) = z {
            node.z.set_initial(zv);
        }
        cursor_y -= h + gap;
    }
}

/// Positions `node` relative to `other` along `anchor` with spacing `gap`.
pub fn align_to(node: &Node3D, other: &Node3D, anchor: AlignAnchor, gap: f64) {
    let ox = other.x.initial();
    let oy = other.y.initial();
    let oz = other.z.initial();
    let ow = other.width.initial();
    let oh = other.height.initial();
    let nw = node.width.initial();
    let nh = node.height.initial();

    match anchor {
        AlignAnchor::Right => {
            node.x.set_initial(ox + (ow + nw) * 0.5 + gap);
            node.y.set_initial(oy);
        }
        AlignAnchor::Left => {
            node.x.set_initial(ox - (ow + nw) * 0.5 - gap);
            node.y.set_initial(oy);
        }
        AlignAnchor::Top => {
            node.x.set_initial(ox);
            node.y.set_initial(oy + (oh + nh) * 0.5 + gap);
        }
        AlignAnchor::Bottom => {
            node.x.set_initial(ox);
            node.y.set_initial(oy - (oh + nh) * 0.5 - gap);
        }
        AlignAnchor::Front => {
            node.x.set_initial(ox);
            node.y.set_initial(oy);
            node.z.set_initial(oz + gap);
        }
        AlignAnchor::Back => {
            node.x.set_initial(ox);
            node.y.set_initial(oy);
            node.z.set_initial(oz - gap);
        }
        AlignAnchor::Center => {
            node.x.set_initial(ox);
            node.y.set_initial(oy);
            node.z.set_initial(oz);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::looks::SpatialGlassLook;
    use crate::units::DurationExt;

    fn approx(a: f32, b: f32, eps: f32) -> bool {
        (a - b).abs() < eps
    }

    #[test]
    fn hierarchy_world_transforms_and_visibility() {
        let parent = Node3D::group().id("parent").pos(100.0, 20.0, 0.0).rot_z(90.0).opacity(0.5);
        let child = Node3D::group().id("child").pos(50.0, 0.0, 10.0).opacity(0.6);
        parent.add(&child);

        assert_eq!(child.parent().unwrap().uid(), parent.uid());
        let wp = child.world_position(None);
        // Rotating (50, 0, 10) by +90 deg around Z gives (0, 50, 10); adding parent gives (100, 70, 10).
        assert!(approx(wp.x, 100.0, 1e-4));
        assert!(approx(wp.y, 70.0, 1e-4));
        assert!(approx(wp.z, 10.0, 1e-4));
        assert!(approx(child.world_opacity(None), 0.3, 1e-5));
        assert!(child.world_visible(None));

        parent.visible.set_initial(false);
        assert!(!child.world_visible(None));

        parent.remove(&child);
        assert!(child.parent().is_none());
        assert!(parent.children().is_empty());
    }

    #[test]
    #[should_panic(expected = "child of itself")]
    fn rejects_self_parenting() {
        let a = Node3D::group().id("a");
        a.add(&a);
    }

    #[test]
    #[should_panic(expected = "Cycle detected")]
    fn rejects_cycle() {
        let a = Node3D::group().id("a");
        let b = Node3D::group().id("b");
        let c = Node3D::group().id("c");
        a.add(&b);
        b.add(&c);
        c.add(&a);
    }

    #[test]
    fn row_stack_and_align_to_layout() {
        let a = Node3D::group().size(100.0, 40.0);
        let b = Node3D::group().size(200.0, 80.0);
        let c = Node3D::group().size(100.0, 60.0);

        row(&[a.clone(), b.clone(), c.clone()], 20.0, LayoutAlign::Start, 0.0, 10.0, Some(-50.0));
        // total_w = 100 + 200 + 100 + 40 = 440 -> cursor starts at -220
        assert!((a.x.initial() - (-170.0)).abs() < 1e-9);
        assert!((b.x.initial() - 0.0).abs() < 1e-9);
        assert!((c.x.initial() - 170.0).abs() < 1e-9);
        // max_h = 80, Start aligns top edges to y + 40 = 50
        assert!((a.y.initial() - 30.0).abs() < 1e-9);
        assert!((b.y.initial() - 10.0).abs() < 1e-9);
        assert!((c.y.initial() - 20.0).abs() < 1e-9);
        assert!((a.z.initial() - (-50.0)).abs() < 1e-9);

        stack(&[a.clone(), b.clone()], 20.0, LayoutAlign::End, 5.0, 0.0, None);
        // total_h = 40 + 80 + 20 = 140 -> cursor starts at +70
        assert!((a.y.initial() - 50.0).abs() < 1e-9);
        assert!((b.y.initial() - (-30.0)).abs() < 1e-9);
        // max_w = 200, End aligns right edges to 5 + 100 = 105
        assert!((a.x.initial() - 55.0).abs() < 1e-9);
        assert!((b.x.initial() - 5.0).abs() < 1e-9);

        let side = Node3D::group().size(60.0, 20.0);
        align_to(&side, &b, AlignAnchor::Right, 15.0);
        assert!((side.x.initial() - (5.0 + 130.0 + 15.0)).abs() < 1e-9);
        assert!((side.y.initial() - (-30.0)).abs() < 1e-9);
        align_to(&side, &b, AlignAnchor::Front, 40.0);
        assert!((side.z.initial() - (-10.0)).abs() < 1e-9);
    }

    #[test]
    fn stage_seek_live_and_builder_fluency() {
        let mut stage = Stage::new()
            .size(1080, 1920)
            .fps(60.0)
            .bg("#101018")
            .set_look(SpatialGlassLook::new())
            .floor(StudioFloorOptions::default());
        assert_eq!(stage.width, 1080);
        assert_eq!(stage.height, 1920);
        assert!(stage.look.is_some());
        assert!(stage.floor.is_some());

        let hero = stage.add(
            Node3D::custom(200.0, 100.0, |_canvas, _t| {})
                .id("hero")
                .hidden()
                .emissive(1.5)
                .render_order(10)
                .oled(0.56, 2.5)
                .cast_shadow(true)
                .dpr(2.0)
                .stylize(false),
        );
        assert_eq!(hero.emissive.initial(), 1.5);
        assert_eq!(hero.render_order_value(), 10);
        assert_eq!(hero.oled_config(), Some(OledOptions::new(0.56, 2.5)));
        assert!(hero.casts_shadow());
        assert!(!hero.stylize_enabled());
        assert!(!hero.visible.initial());

        stage.act(|a| {
            a.run(hero.fade_in(1.0.s().linear()));
            a.at_action(0.0, hero.position.to(Vec3::new(100.0, 0.0, 0.0), 2.0.s().linear()));
        });
        assert!((stage.duration() - 2.0).abs() < 1e-9);

        stage.seek(0.5);
        assert!((stage.current_time() - 0.5).abs() < 1e-9);
        assert!(hero.visible.value());
        assert!((hero.opacity.value() - 0.5).abs() < 1e-9);
        assert!((hero.x.value() - 25.0).abs() < 1e-9);

        // Live pointer signals persist across seek
        stage.pointer_x.set_live(0.8);
        stage.seek(1.0);
        assert!((stage.pointer_x.value() - 0.8).abs() < 1e-9);
        stage.reset_live();
        assert!((stage.pointer_x.value() - 0.5).abs() < 1e-9);
    }
}
