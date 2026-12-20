//! Ergonomic duration, tween, and spring-preset DSL for motion scripts.

use crate::math::{Ease, SpringConfig};

/// Tween timing and easing descriptor accepted by `Prop::to` and `Prop::from_to`.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Tween {
    /// Duration in seconds (`None` uses natural spring settle duration or `0.5s` fallback).
    pub duration: Option<f64>,
    pub ease: Ease,
    pub delay: f64,
}

impl Default for Tween {
    fn default() -> Self {
        Self {
            duration: None,
            ease: Ease::OutCubic,
            delay: 0.0,
        }
    }
}

impl Tween {
    #[inline]
    pub const fn instant() -> Self {
        Self {
            duration: Some(0.0),
            ease: Ease::Linear,
            delay: 0.0,
        }
    }

    #[inline]
    pub fn dur(secs: f64) -> Self {
        Self {
            duration: Some(secs.max(0.0)),
            ease: Ease::OutCubic,
            delay: 0.0,
        }
    }

    #[inline]
    pub const fn spring(cfg: SpringConfig) -> Self {
        Self {
            duration: None,
            ease: Ease::Spring(cfg),
            delay: 0.0,
        }
    }

    #[inline]
    pub const fn ease(mut self, ease: Ease) -> Self {
        self.ease = ease;
        self
    }

    #[inline]
    pub fn delay(mut self, secs: f64) -> Self {
        self.delay = secs.max(0.0);
        self
    }

    #[inline]
    pub fn duration(mut self, secs: f64) -> Self {
        self.duration = Some(secs.max(0.0));
        self
    }

    #[inline]
    pub const fn linear(self) -> Self {
        self.ease(Ease::Linear)
    }

    #[inline]
    pub const fn in_out_cubic(self) -> Self {
        self.ease(Ease::InOutCubic)
    }

    #[inline]
    pub const fn out_cubic(self) -> Self {
        self.ease(Ease::OutCubic)
    }

    #[inline]
    pub const fn in_out_sine(self) -> Self {
        self.ease(Ease::InOutSine)
    }

    #[inline]
    pub const fn out_expo(self) -> Self {
        self.ease(Ease::OutExpo)
    }

    #[inline]
    pub const fn in_expo(self) -> Self {
        self.ease(Ease::InExpo)
    }

    #[inline]
    pub const fn minimum_jerk(self) -> Self {
        self.ease(Ease::MinimumJerk)
    }

    #[inline]
    pub const fn snappy(self) -> Self {
        self.ease(Ease::Spring(SpringConfig::SNAPPY))
    }

    #[inline]
    pub const fn gentle(self) -> Self {
        self.ease(Ease::Spring(SpringConfig::GENTLE))
    }

    #[inline]
    pub const fn bouncy(self) -> Self {
        self.ease(Ease::Spring(SpringConfig::BOUNCY))
    }
}

impl From<f64> for Tween {
    #[inline]
    fn from(secs: f64) -> Self {
        Self::dur(secs)
    }
}

impl From<Ease> for Tween {
    #[inline]
    fn from(ease: Ease) -> Self {
        Self {
            duration: None,
            ease,
            delay: 0.0,
        }
    }
}

impl From<SpringConfig> for Tween {
    #[inline]
    fn from(cfg: SpringConfig) -> Self {
        Self::spring(cfg)
    }
}

/// Extension trait enabling `3.9.s().in_out_sine()` and `250.ms().out_cubic()`.
pub trait DurationExt: Copy {
    fn s(self) -> Tween;
    fn ms(self) -> Tween;
}

impl DurationExt for f64 {
    #[inline]
    fn s(self) -> Tween {
        Tween::dur(self)
    }

    #[inline]
    fn ms(self) -> Tween {
        Tween::dur(self / 1000.0)
    }
}

impl DurationExt for f32 {
    #[inline]
    fn s(self) -> Tween {
        Tween::dur(self as f64)
    }

    #[inline]
    fn ms(self) -> Tween {
        Tween::dur(self as f64 / 1000.0)
    }
}

impl DurationExt for i32 {
    #[inline]
    fn s(self) -> Tween {
        Tween::dur(self.max(0) as f64)
    }

    #[inline]
    fn ms(self) -> Tween {
        Tween::dur(self.max(0) as f64 / 1000.0)
    }
}

impl DurationExt for u32 {
    #[inline]
    fn s(self) -> Tween {
        Tween::dur(self as f64)
    }

    #[inline]
    fn ms(self) -> Tween {
        Tween::dur(self as f64 / 1000.0)
    }
}

/// Spring preset namespace mirroring `spring.*` in TypeScript.
pub struct Spring;

impl Spring {
    #[allow(clippy::should_implement_trait)]
    #[inline]
    pub const fn default() -> SpringConfig {
        SpringConfig::DEFAULT
    }

    #[inline]
    pub const fn snappy() -> SpringConfig {
        SpringConfig::SNAPPY
    }

    #[inline]
    pub const fn gentle() -> SpringConfig {
        SpringConfig::GENTLE
    }

    #[inline]
    pub const fn bouncy() -> SpringConfig {
        SpringConfig::BOUNCY
    }

    #[inline]
    pub const fn custom(stiffness: f64, damping: f64, mass: f64) -> SpringConfig {
        SpringConfig::new(stiffness, damping, mass)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duration_ext_and_builders() {
        let t = 3.9_f64.s().in_out_sine().delay(0.2);
        assert_eq!(t.duration, Some(3.9));
        assert_eq!(t.ease, Ease::InOutSine);
        assert_eq!(t.delay, 0.2);

        let ms = 250_u32.ms().out_cubic();
        assert_eq!(ms.duration, Some(0.25));
        assert_eq!(ms.ease, Ease::OutCubic);

        let neg = (-5_i32).ms();
        assert_eq!(neg.duration, Some(0.0));

        let sp: Tween = Spring::snappy().into();
        assert_eq!(sp.duration, None);
        assert_eq!(sp.ease, Ease::Spring(SpringConfig::SNAPPY));
    }

    #[test]
    fn tween_from_conversions() {
        assert_eq!(Tween::from(1.2), Tween::dur(1.2));
        assert_eq!(Tween::from(Ease::MinimumJerk).ease, Ease::MinimumJerk);
        assert_eq!(Tween::instant().duration, Some(0.0));
        assert_eq!(Tween::instant().ease, Ease::Linear);
    }
}
