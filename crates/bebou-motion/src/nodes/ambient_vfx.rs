//! Deterministic atmospheric particle emitter (`AmbientVfx`), faithfully porting
//! `drawParticles` from TypeScript `src/renderer2d.ts`.
//!
//! Pure function of scene time `t` (scrub-safe & zero drift).

use std::any::Any;
use std::f32::consts::PI;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{BlendMode, Canvas2D};
use crate::math::Color;
use crate::stage::{Node3D, NodeContent};

use super::with_alpha;

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum AmbientVfxPreset {
    Fire,
    Smoke,
    Embers,
    #[default]
    Spores,
    Aura,
    Snow,
    Rain,
}

#[derive(Clone, Debug)]
struct AmbientVfxConfig {
    preset: AmbientVfxPreset,
    count: usize,
    spread_x: f32,
    spread_y: f32,
    speed: Option<f32>,
    wind_x: Option<f32>,
    size: Option<f32>,
    color: Option<Color>,
    color_end: Option<Color>,
    seed: f32,
    lifetime: Option<f32>,
}

impl AmbientVfxConfig {
    fn new(preset: AmbientVfxPreset) -> Self {
        Self {
            preset,
            count: 48,
            spread_x: 120.0,
            spread_y: 40.0,
            speed: None,
            wind_x: None,
            size: None,
            color: None,
            color_end: None,
            seed: 1.0,
            lifetime: None,
        }
    }
}

#[inline]
fn hash01(n: f64) -> f32 {
    let s = (n * 127.1 + 311.7).sin() * 43_758.545_312_3;
    (s - s.floor()) as f32
}

struct AmbientVfxContent {
    cfg: Arc<RwLock<AmbientVfxConfig>>,
}

impl NodeContent for AmbientVfxContent {
    fn kind_name(&self) -> &'static str {
        "ambientVfx"
    }

    fn dirty_hash(&self, _node: &Node3D, _t: f64, _use_live: bool) -> Option<u64> {
        // Animated every frame as a pure function of `t`.
        None
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        let cfg = self.cfg.read().clone();
        let count = cfg.count.clamp(1, 260);
        let spread_x = cfg.spread_x;
        let spread_y = cfg.spread_y;
        let seed = cfg.seed as f64 * 97.31;
        let preset = cfg.preset;
        let t_f = t as f32;

        canvas.save();
        canvas.translate(canvas.width() * 0.5, canvas.height() * 0.5);

        if matches!(
            preset,
            AmbientVfxPreset::Fire
                | AmbientVfxPreset::Embers
                | AmbientVfxPreset::Aura
                | AmbientVfxPreset::Spores
        ) {
            canvas.set_blend_mode(BlendMode::Lighter);
        }

        for i in 0..count {
            let fi = i as f64;
            let fi_f = i as f32;
            let h0 = hash01(seed + fi * 13.7);
            let h1 = hash01(seed + fi * 29.3 + 5.1);
            let h2 = hash01(seed + fi * 47.9 + 11.7);
            let h3 = hash01(seed + fi * 71.1 + 19.3);

            match preset {
                AmbientVfxPreset::Fire => {
                    let life_dur = cfg.lifetime.unwrap_or(0.95) * (0.65 + h2 * 0.7);
                    let life = (t_f / life_dur + h0).rem_euclid(1.0);
                    let spd = cfg.speed.unwrap_or(125.0) * (0.75 + h1 * 0.55);
                    let wind = cfg.wind_x.unwrap_or(8.0);
                    let sway = (t_f * (7.0 + h3 * 6.0) + fi_f * 2.1).sin() * (6.0 + life * 16.0);
                    let px = (h1 - 0.5) * spread_x * (1.0 - life * 0.55) + sway + wind * life * life_dur;
                    let py = (h2 - 0.5) * spread_y * 0.4 - life * spd * life_dur;
                    let sz = cfg.size.unwrap_or(12.0) * (0.65 + h3 * 0.75) * (1.0 - life * 0.72);
                    let alpha = (life * 4.5).min(1.0) * (PI * 0.5);
                    let alpha = alpha.sin() * (1.0 - life) * (1.0 - life * 0.35);
                    if sz < 0.8 || alpha < 0.01 {
                        continue;
                    }

                    let core_col = if life < 0.28 {
                        Color::from_hex("#FFF7C4")
                    } else if life < 0.62 {
                        cfg.color.unwrap_or_else(|| Color::from_hex("#FF9B26"))
                    } else {
                        cfg.color_end.unwrap_or_else(|| Color::from_hex("#DC2626"))
                    };
                    let mid_col = cfg.color.unwrap_or_else(|| Color::from_hex("#FF7B1A"));

                    canvas.save();
                    canvas.set_alpha(1.0);
                    canvas.translate(px, py);
                    canvas.rotate_rad(sway * 0.012);
                    canvas.fill_radial_gradient_ellipse(
                        0.0,
                        0.0,
                        sz * 1.05,
                        sz * 1.65,
                        &[
                            (0.0, with_alpha(core_col, alpha * 0.92)),
                            (0.55, with_alpha(mid_col, alpha * 0.48)),
                            (1.0, Color::rgba(220, 38, 38, 0.0)),
                        ],
                    );
                    canvas.restore();
                }
                AmbientVfxPreset::Smoke => {
                    let life_dur = cfg.lifetime.unwrap_or(2.8) * (0.7 + h2 * 0.6);
                    let life = (t_f / life_dur + h0).rem_euclid(1.0);
                    let spd = cfg.speed.unwrap_or(58.0) * (0.7 + h1 * 0.6);
                    let wind = cfg.wind_x.unwrap_or(26.0);
                    let curl = (t_f * (1.8 + h3 * 1.6) + fi_f * 1.7).sin() * (10.0 + life * 24.0);
                    let px = (h1 - 0.5) * spread_x + curl + wind * life * life_dur;
                    let py = (h2 - 0.5) * spread_y - life * spd * life_dur;
                    let sz = cfg.size.unwrap_or(20.0) * (0.7 + h3 * 0.7) * (0.65 + life * 2.1);
                    let fade_in = (life * 4.0).clamp(0.0, 1.0);
                    let fade_out = ((1.0 - life) * 1.4).clamp(0.0, 1.0);
                    let alpha = fade_in * fade_out * 0.28;
                    if alpha < 0.006 {
                        continue;
                    }

                    let col = cfg.color.unwrap_or_else(|| Color::from_hex("#2D242E"));
                    canvas.fill_radial_gradient_circle(
                        px,
                        py,
                        sz,
                        &[
                            (0.0, with_alpha(col, alpha)),
                            (0.6, with_alpha(col, alpha * 0.45)),
                            (1.0, with_alpha(col, 0.0)),
                        ],
                    );
                }
                AmbientVfxPreset::Embers => {
                    let life_dur = cfg.lifetime.unwrap_or(2.2) * (0.6 + h2 * 0.85);
                    let life = (t_f / life_dur + h0).rem_euclid(1.0);
                    let spd = cfg.speed.unwrap_or(155.0) * (0.65 + h1 * 0.85);
                    let wind = cfg.wind_x.unwrap_or(42.0) * (0.5 + h3);
                    let swirl = (t_f * (3.5 + h3 * 4.5) + fi_f * 2.9).sin() * (18.0 + life * 34.0);
                    let px = (h1 - 0.5) * spread_x + swirl + wind * life * life_dur;
                    let py = (h2 - 0.5) * spread_y - life * spd * life_dur;

                    let prev_life = (life - 0.032).max(0.0);
                    let prev_swirl = ((t_f - 0.032 * life_dur) * (3.5 + h3 * 4.5) + fi_f * 2.9)
                        .sin()
                        * (18.0 + prev_life * 34.0);
                    let ppx = (h1 - 0.5) * spread_x + prev_swirl + wind * prev_life * life_dur;
                    let ppy = (h2 - 0.5) * spread_y - prev_life * spd * life_dur;

                    let flicker = 0.65 + 0.35 * (t_f * (16.0 + h2 * 14.0) + fi_f).sin();
                    let alpha = (life * 6.0).clamp(0.0, 1.0) * (1.0 - life) * flicker;
                    if alpha < 0.02 {
                        continue;
                    }

                    let r = cfg.size.unwrap_or(3.6) * (0.55 + h3 * 0.85) * (1.0 - life * 0.45);
                    let col = if h3 > 0.55 {
                        cfg.color.unwrap_or_else(|| Color::from_hex("#FFD23F"))
                    } else {
                        cfg.color_end.unwrap_or_else(|| Color::from_hex("#FF6B2B"))
                    };

                    canvas.save();
                    canvas.set_alpha(alpha);
                    canvas.draw_line(ppx, ppy, px, py, (r * 0.9).max(1.2), col);
                    canvas.fill_circle(px, py, (r * 0.62).max(1.0), Color::from_hex("#FFF8DC"));
                    canvas.restore();
                }
                AmbientVfxPreset::Spores => {
                    let life_dur = cfg.lifetime.unwrap_or(4.8) * (0.7 + h2 * 0.7);
                    let life = (t_f / life_dur + h0).rem_euclid(1.0);
                    let spd = cfg.speed.unwrap_or(38.0) * (0.5 + h1 * 0.9);
                    let wind = cfg.wind_x.unwrap_or(24.0);
                    let drift = (t_f * (1.2 + h3 * 1.4) + fi_f * 3.1).sin() * 28.0;
                    let px = (h1 - 0.5) * spread_x + drift + wind * life * life_dur;
                    let py = (h2 - 0.5) * spread_y - life * spd * life_dur;
                    let twinkle =
                        0.4 + 0.6 * (0.5 + 0.5 * (t_f * (2.6 + h2 * 3.4) + fi_f * 1.9).sin()).powi(2);
                    let env = (life * PI).sin();
                    let alpha = env * twinkle * 0.92;
                    if alpha < 0.02 {
                        continue;
                    }

                    let r = cfg.size.unwrap_or(3.8) * (0.55 + h3 * 0.9);
                    let col = if h3 > 0.45 {
                        cfg.color.unwrap_or_else(|| Color::from_hex("#FFE8A3"))
                    } else {
                        cfg.color_end.unwrap_or_else(|| Color::from_hex("#FFD23F"))
                    };

                    canvas.fill_radial_gradient_circle(
                        px,
                        py,
                        r * 2.6,
                        &[
                            (0.0, with_alpha(Color::WHITE, alpha)),
                            (0.35, with_alpha(col, alpha * 0.85)),
                            (1.0, with_alpha(col, 0.0)),
                        ],
                    );
                }
                AmbientVfxPreset::Aura => {
                    let life_dur = cfg.lifetime.unwrap_or(1.1) * (0.55 + h2 * 0.75);
                    let life = (t_f / life_dur + h0).rem_euclid(1.0);
                    let spd = cfg.speed.unwrap_or(340.0) * (0.7 + h1 * 0.7);
                    let sway = (t_f * (9.0 + h3 * 8.0) + fi_f * 2.3).sin() * 14.0;
                    let px = (h1 - 0.5) * spread_x + sway;
                    let py = (h2 - 0.5) * spread_y - life * spd * life_dur;
                    let len = cfg.size.unwrap_or(24.0) * (0.7 + h3 * 1.4) * (1.0 - life * 0.4);
                    let alpha = (life * 5.0).clamp(0.0, 1.0) * (1.0 - life) * 0.9;
                    if alpha < 0.02 {
                        continue;
                    }

                    let col = if h3 > 0.42 {
                        cfg.color.unwrap_or_else(|| Color::from_hex("#38BDF8"))
                    } else {
                        cfg.color_end.unwrap_or_else(|| Color::from_hex("#818CF8"))
                    };
                    let x1 = px + sway * 0.14;
                    let y1 = py - len * 0.35;

                    canvas.save();
                    canvas.set_alpha(alpha);
                    canvas.draw_line(px, py + len, x1, y1, (1.5 + h2 * 2.8).max(1.6), col);
                    canvas.fill_circle(x1, y1, 2.0 + h2 * 1.8, Color::from_hex("#E0F2FE"));
                    canvas.restore();
                }
                AmbientVfxPreset::Snow => {
                    let life_dur = cfg.lifetime.unwrap_or(4.2) * (0.65 + h2 * 0.75);
                    let life = (t_f / life_dur + h0).rem_euclid(1.0);
                    let spd = cfg.speed.unwrap_or(125.0) * (0.6 + h1 * 0.9);
                    let wind = cfg.wind_x.unwrap_or(-72.0);
                    let flutter = (t_f * (2.2 + h3 * 2.4) + fi_f * 2.7).sin() * 18.0;
                    let px = (h1 - 0.5) * spread_x + flutter + wind * life * life_dur;
                    let py = (h2 - 0.5) * spread_y + life * spd * life_dur;
                    let r = cfg.size.unwrap_or(3.2) * (0.45 + h3 * 0.95);
                    let alpha = (life * PI).sin() * (0.45 + h2 * 0.5);
                    if alpha < 0.02 {
                        continue;
                    }

                    let col = cfg.color.unwrap_or_else(|| Color::from_hex("#F1F5F9"));
                    canvas.save();
                    canvas.set_alpha(alpha);
                    canvas.fill_circle(px, py, r, col);
                    canvas.restore();
                }
                AmbientVfxPreset::Rain => {
                    let life_dur = cfg.lifetime.unwrap_or(0.75) * (0.65 + h2 * 0.65);
                    let life = (t_f / life_dur + h0).rem_euclid(1.0);
                    let spd = cfg.speed.unwrap_or(680.0) * (0.8 + h1 * 0.4);
                    let wind = cfg.wind_x.unwrap_or(-160.0);
                    let px = (h1 - 0.5) * spread_x + wind * life * life_dur;
                    let py = (h2 - 0.5) * spread_y + life * spd * life_dur;
                    let len = cfg.size.unwrap_or(26.0) * (0.7 + h3 * 0.7);
                    let alpha = (life * PI).sin() * 0.55;
                    if alpha < 0.02 {
                        continue;
                    }

                    let col = cfg.color.unwrap_or_else(|| Color::from_hex("#BAE6FD"));
                    canvas.save();
                    canvas.set_alpha(alpha);
                    canvas.draw_line(
                        px,
                        py,
                        px + (wind / spd.max(1.0)) * len,
                        py + len,
                        1.4,
                        col,
                    );
                    canvas.restore();
                }
            }
        }

        canvas.restore();
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for a deterministic atmospheric particle emitter node.
#[derive(Clone)]
pub struct AmbientVfx {
    pub node: Node3D,
    cfg: Arc<RwLock<AmbientVfxConfig>>,
}

impl_node_builders!(AmbientVfx);

impl AmbientVfx {
    pub fn new(preset: AmbientVfxPreset) -> Self {
        let cfg = Arc::new(RwLock::new(AmbientVfxConfig::new(preset)));
        let content = AmbientVfxContent {
            cfg: Arc::clone(&cfg),
        };
        let node = Node3D::new(content)
            .size(640.0, 640.0)
            .cast_shadow(false);
        Self { node, cfg }
    }

    pub fn count(self, count: usize) -> Self {
        self.cfg.write().count = count.clamp(1, 260);
        self
    }

    pub fn spread(self, spread_x: f32, spread_y: f32) -> Self {
        {
            let mut cfg = self.cfg.write();
            cfg.spread_x = spread_x;
            cfg.spread_y = spread_y;
        }
        self
    }

    pub fn speed(self, speed: f32) -> Self {
        self.cfg.write().speed = Some(speed);
        self
    }

    pub fn wind_x(self, wind_x: f32) -> Self {
        self.cfg.write().wind_x = Some(wind_x);
        self
    }

    pub fn particle_size(self, size: f32) -> Self {
        self.cfg.write().size = Some(size);
        self
    }

    pub fn color(self, color: impl Into<Color>) -> Self {
        self.cfg.write().color = Some(color.into());
        self
    }

    pub fn color_end(self, color: impl Into<Color>) -> Self {
        self.cfg.write().color_end = Some(color.into());
        self
    }

    pub fn seed(self, seed: f32) -> Self {
        self.cfg.write().seed = seed;
        self
    }

    pub fn lifetime(self, secs: f32) -> Self {
        self.cfg.write().lifetime = Some(secs.max(0.05));
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_presets_render_deterministically_and_non_empty() {
        for preset in [
            AmbientVfxPreset::Fire,
            AmbientVfxPreset::Smoke,
            AmbientVfxPreset::Embers,
            AmbientVfxPreset::Spores,
            AmbientVfxPreset::Aura,
            AmbientVfxPreset::Snow,
            AmbientVfxPreset::Rain,
        ] {
            let vfx = AmbientVfx::new(preset)
                .count(48)
                .spread(260.0, 220.0)
                .seed(3.0)
                .size(480.0, 480.0);

            let mut c1 = Canvas2D::new(480.0, 480.0, 1.0);
            let mut c2 = Canvas2D::new(480.0, 480.0, 1.0);
            vfx.content().render_surface(&vfx, &mut c1, 1.25, false);
            vfx.content().render_surface(&vfx, &mut c2, 1.25, false);

            assert_eq!(
                c1.as_premul_rgba(),
                c2.as_premul_rgba(),
                "preset {preset:?} was not deterministic"
            );
            let lit = c1
                .as_premul_rgba()
                .chunks_exact(4)
                .filter(|p| p[3] > 2)
                .count();
            assert!(lit > 20, "preset {preset:?} rendered too few pixels: {lit}");
        }
    }
}
