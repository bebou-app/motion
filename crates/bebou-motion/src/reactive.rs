//! Dual-mode reactive `Prop<T>` and deterministic two-pass timeline compiler.

use std::fmt;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::math::{
    Color, Ease, SpringConfig, Vec2, Vec3, apply_easing, clamp, estimate_spring_duration, lerp,
    solve_spring, step_spring_scalar,
};
use crate::units::Tween;

/// Value types that can be animated by [`Prop<T>`].
pub trait PropValue: Clone + Send + Sync + 'static {
    const IS_DISCRETE: bool = false;

    fn interpolate(from: &Self, to: &Self, e: f64) -> Self;
    fn encode_channels(&self, out: &mut Vec<f64>);
    fn decode_channels(channels: &[f64]) -> Self;
}

impl PropValue for f64 {
    #[inline]
    fn interpolate(from: &Self, to: &Self, e: f64) -> Self {
        lerp(*from, *to, e)
    }

    #[inline]
    fn encode_channels(&self, out: &mut Vec<f64>) {
        out.clear();
        out.push(*self);
    }

    #[inline]
    fn decode_channels(channels: &[f64]) -> Self {
        channels[0]
    }
}

impl PropValue for f32 {
    #[inline]
    fn interpolate(from: &Self, to: &Self, e: f64) -> Self {
        lerp(*from as f64, *to as f64, e) as f32
    }

    #[inline]
    fn encode_channels(&self, out: &mut Vec<f64>) {
        out.clear();
        out.push(*self as f64);
    }

    #[inline]
    fn decode_channels(channels: &[f64]) -> Self {
        channels[0] as f32
    }
}

impl PropValue for Vec2 {
    #[inline]
    fn interpolate(from: &Self, to: &Self, e: f64) -> Self {
        Vec2::new(
            lerp(from.x as f64, to.x as f64, e) as f32,
            lerp(from.y as f64, to.y as f64, e) as f32,
        )
    }

    #[inline]
    fn encode_channels(&self, out: &mut Vec<f64>) {
        out.clear();
        out.push(self.x as f64);
        out.push(self.y as f64);
    }

    #[inline]
    fn decode_channels(channels: &[f64]) -> Self {
        Vec2::new(channels[0] as f32, channels[1] as f32)
    }
}

impl PropValue for Vec3 {
    #[inline]
    fn interpolate(from: &Self, to: &Self, e: f64) -> Self {
        Vec3::new(
            lerp(from.x as f64, to.x as f64, e) as f32,
            lerp(from.y as f64, to.y as f64, e) as f32,
            lerp(from.z as f64, to.z as f64, e) as f32,
        )
    }

    #[inline]
    fn encode_channels(&self, out: &mut Vec<f64>) {
        out.clear();
        out.push(self.x as f64);
        out.push(self.y as f64);
        out.push(self.z as f64);
    }

    #[inline]
    fn decode_channels(channels: &[f64]) -> Self {
        Vec3::new(channels[0] as f32, channels[1] as f32, channels[2] as f32)
    }
}

impl PropValue for Color {
    #[inline]
    fn interpolate(from: &Self, to: &Self, e: f64) -> Self {
        Color::lerp_oklab(*from, *to, e as f32)
    }

    #[inline]
    fn encode_channels(&self, out: &mut Vec<f64>) {
        let [l, a, b, alpha] = self.to_oklab();
        out.clear();
        out.push(l as f64);
        out.push(a as f64);
        out.push(b as f64);
        out.push(alpha as f64);
    }

    #[inline]
    fn decode_channels(channels: &[f64]) -> Self {
        Color::from_oklab(
            channels[0] as f32,
            channels[1] as f32,
            channels[2] as f32,
            channels[3] as f32,
        )
    }
}

macro_rules! impl_discrete_prop_value {
    ($($ty:ty),* $(,)?) => {
        $(
            impl PropValue for $ty {
                const IS_DISCRETE: bool = true;

                #[inline]
                fn interpolate(from: &Self, to: &Self, e: f64) -> Self {
                    if e >= 1.0 { to.clone() } else { from.clone() }
                }

                #[inline]
                fn encode_channels(&self, out: &mut Vec<f64>) {
                    out.clear();
                }

                #[inline]
                fn decode_channels(_channels: &[f64]) -> Self {
                    unreachable!("discrete PropValue must not be decoded from spring channels")
                }
            }
        )*
    };
}

impl_discrete_prop_value!(bool, String, usize, i32);

/// Resolves effective duration in seconds for an easing and optional explicit duration.
pub fn resolve_ease_duration(ease: Ease, duration: Option<f64>) -> f64 {
    if let Some(d) = duration {
        return d.max(0.0);
    }
    match ease.spring_config() {
        Some(cfg) => estimate_spring_duration(cfg),
        None => 0.5,
    }
}

#[derive(Clone, Debug)]
struct CompiledSegment<T: PropValue> {
    start: f64,
    end: f64,
    /// Unclamped original end time used so truncating `end` never distorts curves.
    orig_end: f64,
    from: T,
    to: T,
    ease: Ease,
    hold: bool,
}

struct PropInner<T: PropValue> {
    initial: T,
    segments: Vec<CompiledSegment<T>>,
    active_time: f64,
    live_mode: bool,
    live_channels: Vec<f64>,
    live_vel: Vec<f64>,
    live_target: Option<Vec<f64>>,
    live_spring_cfg: SpringConfig,
    live_discrete: T,
}

impl<T: PropValue> PropInner<T> {
    fn at(&self, t: f64) -> T {
        if self.segments.is_empty() || t < self.segments[0].start {
            return self.initial.clone();
        }
        let segs = &self.segments;
        let mut prev_seg = &segs[0];
        for (i, seg) in segs.iter().enumerate() {
            if t < seg.start {
                return Self::eval_settled_segment(prev_seg, t);
            }
            let next_start = if i + 1 < segs.len() {
                segs[i + 1].start
            } else {
                f64::INFINITY
            };
            if t < seg.end || (t == seg.end && t < next_start) {
                return Self::eval_active_segment(seg, t);
            }
            prev_seg = seg;
        }
        Self::eval_settled_segment(prev_seg, t)
    }

    fn eval_active_segment(seg: &CompiledSegment<T>, t: f64) -> T {
        if seg.hold {
            return seg.from.clone();
        }
        let span = seg.orig_end - seg.start;
        if span <= 0.0 {
            return seg.to.clone();
        }
        let elapsed = t - seg.start;
        let u = clamp(elapsed / span, 0.0, 1.0);
        if T::IS_DISCRETE {
            return if u >= 1.0 {
                seg.to.clone()
            } else {
                seg.from.clone()
            };
        }
        let e = if let Some(cfg) = seg.ease.spring_config() {
            solve_spring(elapsed, cfg)
        } else {
            apply_easing(u, seg.ease, Some(elapsed))
        };
        T::interpolate(&seg.from, &seg.to, e)
    }

    fn eval_settled_segment(seg: &CompiledSegment<T>, t: f64) -> T {
        if seg.hold {
            return seg.from.clone();
        }
        if seg.orig_end <= seg.start {
            return seg.to.clone();
        }
        if let Some(cfg) = seg.ease.spring_config()
            && !T::IS_DISCRETE
        {
            let elapsed = (t - seg.start).max(0.0);
            let e = solve_spring(elapsed, cfg);
            return T::interpolate(&seg.from, &seg.to, e);
        }
        seg.to.clone()
    }

    fn encode_live_value(&mut self, value: &T, zero_velocity: bool) {
        if T::IS_DISCRETE {
            self.live_discrete = value.clone();
            return;
        }
        value.encode_channels(&mut self.live_channels);
        if zero_velocity || self.live_vel.len() != self.live_channels.len() {
            self.live_vel.clear();
            self.live_vel.resize(self.live_channels.len(), 0.0);
        }
    }

    fn decode_live_value(&self) -> T {
        if T::IS_DISCRETE {
            self.live_discrete.clone()
        } else {
            T::decode_channels(&self.live_channels)
        }
    }

    /// Keeps segments sorted and non-overlapping while preserving `orig_end` on truncated segments.
    fn append_segment(&mut self, seg: CompiledSegment<T>) {
        let mut out = Vec::with_capacity(self.segments.len() + 1);
        for existing in self.segments.drain(..) {
            if existing.end <= seg.start {
                out.push(existing);
            } else if existing.start < seg.start {
                out.push(CompiledSegment {
                    end: seg.start,
                    ..existing
                });
            }
            // Existing segments starting at or after `seg.start` are superseded.
        }
        out.push(seg);
        self.segments = out;
    }
}

/// Dual-mode reactive property backed by `Arc<RwLock<_>>`.
///
/// - Timeline mode (`at(t)` / `seek(t)`): pure deterministic `f(t)` with zero drift.
/// - Live mode (`set_live(v)` / `spring_to(v, cfg)` / `step_live(dt)`): real-time analytical
///   springs that never mutate compiled timeline tracks.
pub struct Prop<T: PropValue> {
    inner: Arc<RwLock<PropInner<T>>>,
}

impl<T: PropValue> Clone for Prop<T> {
    #[inline]
    fn clone(&self) -> Self {
        Self {
            inner: Arc::clone(&self.inner),
        }
    }
}

impl<T: PropValue + fmt::Debug> fmt::Debug for Prop<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Prop").field("value", &self.value()).finish()
    }
}

impl<T: PropValue> Prop<T> {
    pub fn new(initial: T) -> Self {
        Self {
            inner: Arc::new(RwLock::new(PropInner {
                live_discrete: initial.clone(),
                initial,
                segments: Vec::new(),
                active_time: 0.0,
                live_mode: false,
                live_channels: Vec::new(),
                live_vel: Vec::new(),
                live_target: None,
                live_spring_cfg: SpringConfig::DEFAULT,
            })),
        }
    }

    pub fn initial(&self) -> T {
        self.inner.read().initial.clone()
    }

    pub fn set_initial(&self, v: T) {
        let mut inner = self.inner.write();
        inner.initial = v.clone();
        if inner.live_mode {
            inner.encode_live_value(&v, true);
            inner.live_target = None;
        }
    }

    /// Pure deterministic timeline evaluation `f(t)`. Never reads or mutates live state.
    pub fn at(&self, t: f64) -> T {
        self.inner.read().at(t)
    }

    pub fn value(&self) -> T {
        let inner = self.inner.read();
        if !inner.live_mode {
            inner.at(inner.active_time)
        } else {
            inner.decode_live_value()
        }
    }

    /// Advances timeline read cursor without clearing active live overrides/springs.
    pub fn set_time(&self, t: f64) {
        self.inner.write().active_time = t;
    }

    /// Seeks deterministic timeline evaluation to `t` seconds (clears live override).
    pub fn seek(&self, t: f64) {
        let mut inner = self.inner.write();
        inner.active_time = t;
        inner.live_mode = false;
        inner.live_target = None;
    }

    /// Imperatively sets the live value without mutating compiled timeline tracks.
    pub fn set_live(&self, v: T) {
        let mut inner = self.inner.write();
        inner.live_mode = true;
        inner.live_target = None;
        inner.encode_live_value(&v, true);
    }

    /// Smoothly springs the live value toward `target` on `step_live(dt)`.
    pub fn spring_to(&self, target: T, cfg: SpringConfig) {
        let mut inner = self.inner.write();
        if !inner.live_mode {
            let seed = inner.at(inner.active_time);
            inner.live_mode = true;
            inner.encode_live_value(&seed, true);
        }
        if T::IS_DISCRETE {
            inner.live_discrete = target;
            inner.live_target = None;
            return;
        }
        let mut tgt_channels = Vec::with_capacity(inner.live_channels.len());
        target.encode_channels(&mut tgt_channels);
        inner.live_target = Some(tgt_channels);
        inner.live_spring_cfg = cfg;
    }

    /// Advances live analytical springs by `dt` seconds (clamped to `<= 0.05s`).
    pub fn step_live(&self, dt: f64) {
        if T::IS_DISCRETE || !dt.is_finite() || dt <= 0.0 {
            return;
        }
        let mut inner = self.inner.write();
        if !inner.live_mode {
            return;
        }
        let Some(targets) = inner.live_target.clone() else {
            return;
        };
        let clamped_dt = clamp(dt, 0.0, 0.05);
        let cfg = inner.live_spring_cfg;
        let mut all_settled = true;
        for i in 0..inner.live_channels.len() {
            let (next_pos, next_vel) = step_spring_scalar(
                inner.live_channels[i],
                inner.live_vel[i],
                targets[i],
                clamped_dt,
                cfg,
            );
            inner.live_channels[i] = next_pos;
            inner.live_vel[i] = next_vel;
            if next_vel != 0.0 || next_pos != targets[i] {
                all_settled = false;
            }
        }
        if all_settled {
            inner.live_target = None;
        }
    }

    /// Exits live mode and returns to pure deterministic timeline evaluation.
    pub fn reset_live(&self) {
        let mut inner = self.inner.write();
        inner.live_mode = false;
        inner.live_target = None;
        inner.live_channels.clear();
        inner.live_vel.clear();
    }

    pub fn is_live(&self) -> bool {
        self.inner.read().live_mode
    }

    pub fn has_active_live_spring(&self) -> bool {
        self.inner.read().live_target.is_some()
    }

    pub fn compiled_end(&self) -> f64 {
        self.inner
            .read()
            .segments
            .last()
            .map(|s| s.end)
            .unwrap_or(0.0)
    }

    pub fn clear_timeline(&self) {
        self.inner.write().segments.clear();
    }

    /// Animates from the current compiled value at clip start time to `target`.
    pub fn to(&self, target: T, tween: impl Into<Tween>) -> Action {
        Action::Clip(Arc::new(ClipSpec {
            prop: self.clone(),
            from: None,
            to: Some(target),
            hold: false,
            tween: tween.into(),
        }))
    }

    /// Animates explicitly from `from` to `to`.
    pub fn from_to(&self, from: T, to: T, tween: impl Into<Tween>) -> Action {
        Action::Clip(Arc::new(ClipSpec {
            prop: self.clone(),
            from: Some(from),
            to: Some(to),
            hold: false,
            tween: tween.into(),
        }))
    }

    /// Instantaneous 0-second set to `target`.
    pub fn snap(&self, target: T) -> Action {
        self.to(target, Tween::instant())
    }

    /// Holds the current value for `duration` seconds.
    pub fn hold(&self, duration: f64) -> Action {
        Action::Clip(Arc::new(ClipSpec {
            prop: self.clone(),
            from: None,
            to: None,
            hold: true,
            tween: Tween::dur(duration).linear(),
        }))
    }
}

/// Type-erased reactive property interface for `Stage::all_props()`.
pub trait AnyProp: Send + Sync {
    fn set_time(&self, t: f64);
    fn seek(&self, t: f64);
    fn step_live(&self, dt: f64);
    fn reset_live(&self);
    fn has_active_live_spring(&self) -> bool;
    fn compiled_end(&self) -> f64;
    fn clear_timeline(&self);
}

impl<T: PropValue> AnyProp for Prop<T> {
    fn set_time(&self, t: f64) {
        Prop::set_time(self, t);
    }

    fn seek(&self, t: f64) {
        Prop::seek(self, t);
    }

    fn step_live(&self, dt: f64) {
        Prop::step_live(self, dt);
    }

    fn reset_live(&self) {
        Prop::reset_live(self);
    }

    fn has_active_live_spring(&self) -> bool {
        Prop::has_active_live_spring(self)
    }

    fn compiled_end(&self) -> f64 {
        Prop::compiled_end(self)
    }

    fn clear_timeline(&self) {
        Prop::clear_timeline(self);
    }
}

/// Type-erased clip action compiler hook.
pub trait ClipCompile: Send + Sync {
    fn compile(&self, start_time: f64) -> f64;
}

struct ClipSpec<T: PropValue> {
    prop: Prop<T>,
    from: Option<T>,
    to: Option<T>,
    hold: bool,
    tween: Tween,
}

impl<T: PropValue> ClipCompile for ClipSpec<T> {
    fn compile(&self, start_time: f64) -> f64 {
        let seg_start = start_time + self.tween.delay.max(0.0);
        let mut inner = self.prop.inner.write();
        let from_val = match &self.from {
            Some(v) => v.clone(),
            None => inner.at(seg_start),
        };
        if self.hold {
            let dur = self.tween.duration.unwrap_or(0.0).max(0.0);
            let seg_end = seg_start + dur;
            inner.append_segment(CompiledSegment {
                start: seg_start,
                end: seg_end,
                orig_end: seg_end,
                from: from_val.clone(),
                to: from_val,
                ease: Ease::Linear,
                hold: true,
            });
            return seg_end;
        }

        let ease = self.tween.ease;
        let dur = resolve_ease_duration(ease, self.tween.duration);
        let seg_end = seg_start + dur;
        let to_val = self.to.clone().unwrap_or_else(|| from_val.clone());
        inner.append_segment(CompiledSegment {
            start: seg_start,
            end: seg_end,
            orig_end: seg_end,
            from: from_val,
            to: to_val,
            ease,
            hold: false,
        });
        seg_end
    }
}

/// Declarative timeline choreography node.
#[derive(Clone)]
pub enum Action {
    Clip(Arc<dyn ClipCompile>),
    Chain(Vec<Action>),
    All(Vec<Action>),
    At(f64, Vec<Action>),
    Stagger(f64, Vec<Action>),
    Wait(f64),
    Deferred(Arc<dyn Fn(f64) -> Action + Send + Sync>),
    Empty,
}

impl fmt::Debug for Action {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Clip(_) => f.write_str("Action::Clip(..)"),
            Self::Chain(list) => f.debug_tuple("Action::Chain").field(list).finish(),
            Self::All(list) => f.debug_tuple("Action::All").field(list).finish(),
            Self::At(t, list) => f.debug_tuple("Action::At").field(t).field(list).finish(),
            Self::Stagger(d, list) => f.debug_tuple("Action::Stagger").field(d).field(list).finish(),
            Self::Wait(d) => f.debug_tuple("Action::Wait").field(d).finish(),
            Self::Deferred(_) => f.write_str("Action::Deferred(..)"),
            Self::Empty => f.write_str("Action::Empty"),
        }
    }
}

fn compile_all(actions: &[Action], start_time: f64) -> f64 {
    let mut max_end = start_time;
    // Compile non-deferred actions first so deferred targets (e.g. camera flyTo({ lookAt: node }))
    // observe sibling animations running concurrently at destination time.
    let mut deferred = Vec::new();
    for child in actions {
        if matches!(child, Action::Deferred(_)) {
            deferred.push(child);
        } else {
            let end = compile_action_node(child, start_time);
            if end > max_end {
                max_end = end;
            }
        }
    }
    for child in deferred {
        let end = compile_action_node(child, start_time);
        if end > max_end {
            max_end = end;
        }
    }
    max_end
}

fn compile_action_node(action: &Action, start_time: f64) -> f64 {
    match action {
        Action::Empty => start_time,
        Action::Wait(dur) => start_time + dur.max(0.0),
        Action::Deferred(resolve) => {
            let resolved = resolve(start_time);
            compile_action_node(&resolved, start_time)
        }
        Action::At(t, actions) => compile_all(actions, t.max(0.0)),
        Action::Chain(actions) => {
            let mut cursor = start_time;
            for child in actions {
                cursor = compile_action_node(child, cursor);
            }
            cursor
        }
        Action::All(actions) => compile_all(actions, start_time),
        Action::Stagger(delay, actions) => {
            let mut max_end = start_time;
            let step = delay.max(0.0);
            for (i, child) in actions.iter().enumerate() {
                let end = compile_action_node(child, start_time + i as f64 * step);
                if end > max_end {
                    max_end = end;
                }
            }
            max_end
        }
        Action::Clip(clip) => clip.compile(start_time),
    }
}

/// Closure-based choreography builder passed to `compile_act` and `Stage::act`.
#[derive(Default)]
pub struct ActBuilder {
    actions: Vec<Action>,
}

impl ActBuilder {
    #[inline]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn run(&mut self, action: Action) -> &mut Self {
        self.actions.push(action);
        self
    }

    /// Alias for [`ActBuilder::run`] for readability with `Prop::snap`.
    #[inline]
    pub fn snap(&mut self, action: Action) -> &mut Self {
        self.run(action)
    }

    pub fn at(&mut self, t: f64, f: impl FnOnce(&mut ActBuilder)) -> &mut Self {
        let mut child = ActBuilder::new();
        f(&mut child);
        self.actions.push(Action::At(t, child.into_actions()));
        self
    }

    pub fn at_action(&mut self, t: f64, action: Action) -> &mut Self {
        self.actions.push(Action::At(t, vec![action]));
        self
    }

    pub fn chain(&mut self, f: impl FnOnce(&mut ActBuilder)) -> &mut Self {
        let mut child = ActBuilder::new();
        f(&mut child);
        self.actions.push(Action::Chain(child.into_actions()));
        self
    }

    pub fn all(&mut self, f: impl FnOnce(&mut ActBuilder)) -> &mut Self {
        let mut child = ActBuilder::new();
        f(&mut child);
        self.actions.push(Action::All(child.into_actions()));
        self
    }

    pub fn stagger(&mut self, step_sec: f64, f: impl FnOnce(&mut ActBuilder)) -> &mut Self {
        let mut child = ActBuilder::new();
        f(&mut child);
        self.actions
            .push(Action::Stagger(step_sec, child.into_actions()));
        self
    }

    pub fn wait(&mut self, dur: f64) -> &mut Self {
        self.actions.push(Action::Wait(dur));
        self
    }

    pub fn into_actions(self) -> Vec<Action> {
        self.actions
    }

    pub fn into_action(mut self) -> Action {
        match self.actions.len() {
            0 => Action::Empty,
            1 => self.actions.pop().unwrap(),
            _ => Action::All(self.actions),
        }
    }
}

/// Runs a choreography builder closure and compiles all declared actions onto `Prop<T>` tracks.
pub fn compile_act<F>(f: F, start_time: f64) -> f64
where
    F: FnOnce(&mut ActBuilder),
{
    let mut builder = ActBuilder::new();
    f(&mut builder);
    let roots = builder.into_actions();
    compile_all(&roots, start_time)
}

/// Compiles a standalone `Action` starting at `start_time`.
pub fn compile_action(action: &Action, start_time: f64) -> f64 {
    compile_action_node(action, start_time)
}

#[inline]
pub fn action_all(actions: Vec<Action>) -> Action {
    Action::All(actions)
}

#[inline]
pub fn action_chain(actions: Vec<Action>) -> Action {
    Action::Chain(actions)
}

#[inline]
pub fn action_at(time_sec: f64, actions: Vec<Action>) -> Action {
    Action::At(time_sec, actions)
}

#[inline]
pub fn action_stagger(step_sec: f64, actions: Vec<Action>) -> Action {
    Action::Stagger(step_sec, actions)
}

#[inline]
pub fn action_wait(duration_sec: f64) -> Action {
    Action::Wait(duration_sec)
}

#[inline]
pub fn action_deferred<F>(f: F) -> Action
where
    F: Fn(f64) -> Action + Send + Sync + 'static,
{
    Action::Deferred(Arc::new(f))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::units::DurationExt;

    fn approx(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() < eps
    }

    #[test]
    fn orig_end_preserved_on_segment_truncation() {
        let p = Prop::new(0.0_f64);
        // Compile a 10s linear tween from 0 -> 100, then interrupt at t = 2s to jump to 50 over 1s.
        compile_act(
            |a| {
                a.at_action(0.0, p.to(100.0, 10.0.s().linear()));
                a.at_action(2.0, p.to(50.0, 1.0.s().linear()));
            },
            0.0,
        );

        // At t = 1s, truncated segment must STILL follow the original 10s curve (value = 10, NOT 50).
        assert!(approx(p.at(1.0), 10.0, 1e-9));
        // At t = 2s, new segment starts from p.at(2.0) = 20.
        assert!(approx(p.at(2.0), 20.0, 1e-9));
        assert!(approx(p.at(2.5), 35.0, 1e-9));
        assert!(approx(p.at(3.0), 50.0, 1e-9));
        assert!(approx(p.at(10.0), 50.0, 1e-9));
    }

    #[test]
    fn two_pass_deferred_compilation_in_all() {
        let node_x = Prop::new(0.0_f64);
        let cam_target_x = Prop::new(0.0_f64);
        let nx = node_x.clone();
        let ct = cam_target_x.clone();

        // Deferred action is listed BEFORE the sibling animation on node_x.
        compile_act(
            |a| {
                a.all(|g| {
                    g.run(action_deferred(move |start| {
                        let dest = nx.at(start + 2.0);
                        ct.to(dest, 2.0.s().linear())
                    }));
                    g.run(node_x.to(400.0, 2.0.s().linear()));
                });
            },
            0.0,
        );

        assert!(approx(cam_target_x.at(2.0), 400.0, 1e-9));
        assert!(approx(cam_target_x.at(1.0), 200.0, 1e-9));
    }

    #[test]
    fn chain_stagger_wait_and_snap() {
        let p = Prop::new(0.0_f64);
        let end = compile_act(
            |a| {
                a.chain(|c| {
                    c.run(p.snap(10.0));
                    c.wait(1.0);
                    c.run(p.to(20.0, 1.0.s().linear()));
                });
            },
            0.0,
        );
        assert!(approx(end, 2.0, 1e-9));
        assert!(approx(p.at(0.0), 10.0, 1e-9));
        assert!(approx(p.at(0.5), 10.0, 1e-9));
        assert!(approx(p.at(1.5), 15.0, 1e-9));
        assert!(approx(p.at(2.0), 20.0, 1e-9));
    }

    #[test]
    fn oklab_color_prop_and_discrete_prop() {
        let c = Prop::new(Color::from_hex("#000000"));
        let b = Prop::new(false);
        compile_act(
            |a| {
                a.run(c.to(Color::WHITE, 1.0.s().linear()));
                a.at_action(0.5, b.from_to(false, true, 1.0.s().linear()));
            },
            0.0,
        );
        let mid = c.at(0.5);
        assert!((mid.r - mid.g).abs() < 1e-3);
        assert!(mid.r > 0.3 && mid.r < 0.7);

        assert!(!b.at(0.0));
        assert!(!b.at(1.49));
        assert!(b.at(1.5));
    }

    #[test]
    fn live_mode_isolated_from_timeline() {
        let p = Prop::new(0.0_f64);
        compile_act(|a| { a.run(p.to(100.0, 1.0.s().linear())); }, 0.0);

        p.seek(0.5);
        assert!(approx(p.value(), 50.0, 1e-9));

        p.spring_to(200.0, SpringConfig::SNAPPY);
        assert!(p.is_live());
        assert!(p.has_active_live_spring());
        // Pure deterministic `at(t)` ignores live state.
        assert!(approx(p.at(0.5), 50.0, 1e-9));

        for _ in 0..120 {
            p.step_live(1.0 / 60.0);
        }
        assert!(approx(p.value(), 200.0, 1e-3));
        assert!(!p.has_active_live_spring());

        p.reset_live();
        assert!(!p.is_live());
        assert!(approx(p.value(), 50.0, 1e-9));
    }

    #[test]
    fn any_prop_trait_object_works() {
        let p = Prop::new(Vec3::ZERO);
        let any: Box<dyn AnyProp> = Box::new(p.clone());
        compile_act(|a| { a.run(p.to(Vec3::new(10.0, 20.0, 30.0), 2.0.s().linear())); }, 0.0);
        assert!(approx(any.compiled_end(), 2.0, 1e-9));
        any.seek(1.0);
        assert_eq!(p.value(), Vec3::new(5.0, 10.0, 15.0));
        any.clear_timeline();
        assert_eq!(any.compiled_end(), 0.0);
    }
}
