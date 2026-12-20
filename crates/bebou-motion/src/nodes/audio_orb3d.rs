//! Analytical 3D audio-reactive luminous ribbon & orbital pearl sphere.
//!
//! Renders HiDPI 3D spherical-harmonic meridian ribbons, a hollow glowing cavity,
//! a Fresnel optical rim, rotating specular arc, and depth-sorted golden-angle bokeh pearls
//! driven by real [`SoundtrackHandle`] FFT bands (`rms`, `bass`, `mid`, `high`) or a
//! deterministic 124 BPM synthetic groove fallback.

use std::any::Any;
use std::f32::consts::{PI, TAU};
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{BlendMode, Canvas2D};
use crate::math::Color;
use crate::reactive::{AnyProp, Prop};
use crate::soundtrack::SoundtrackHandle;
use crate::stage::{Node3D, NodeContent, Stage};

use super::{eval_f64, with_alpha};

pub const DEFAULT_AUDIO_ORB_PALETTE: &[&str] = &[
    "#38BDF8", "#6366F1", "#A855F7", "#F472B6", "#FFD23F",
];

const GOLDEN_ANGLE: f32 = PI * (3.0 - 2.236_068); // PI * (3 - sqrt(5))

#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct AudioOrbBands {
    pub rms: f32,
    pub bass: f32,
    pub mid: f32,
    pub high: f32,
}

#[derive(Clone, Debug)]
struct AudioOrbConfig {
    radius: f32,
    palette: Vec<Color>,
    ribbons: usize,
    pearls: usize,
    reactivity: f32,
}

impl Default for AudioOrbConfig {
    fn default() -> Self {
        Self {
            radius: 150.0,
            palette: DEFAULT_AUDIO_ORB_PALETTE
                .iter()
                .map(|hex| Color::from_hex(hex))
                .collect(),
            ribbons: 28,
            pearls: 48,
            reactivity: 1.0,
        }
    }
}

#[inline]
fn lerp_f32(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

fn sample_palette(palette: &[Color], u: f32) -> Color {
    let count = palette.len();
    if count == 0 {
        return Color::from_hex("#38BDF8");
    }
    if count == 1 {
        return palette[0];
    }
    let wrapped = u.rem_euclid(1.0);
    let scaled = wrapped * count as f32;
    let idx0 = (scaled.floor() as usize) % count;
    let idx1 = (idx0 + 1) % count;
    let frac = scaled - scaled.floor();
    let c0 = palette[idx0];
    let c1 = palette[idx1];
    Color {
        r: lerp_f32(c0.r, c1.r, frac),
        g: lerp_f32(c0.g, c1.g, frac),
        b: lerp_f32(c0.b, c1.b, frac),
        a: 1.0,
    }
}

/// Deterministic 124 BPM synthetic groove used when no soundtrack is attached.
pub fn evaluate_synthetic_pulse(t: f64) -> AudioOrbBands {
    let time = t.max(0.0);
    const BPM: f64 = 124.0;
    let beat = (time * BPM) / 60.0;
    let beat_frac = beat - beat.floor();
    let half_frac = beat * 2.0 - (beat * 2.0).floor();

    let kick = (-beat_frac * 7.5).exp();
    let sub_swell = 0.22 + 0.14 * (time * 1.15).sin();
    let bass = (sub_swell + 0.62 * kick).clamp(0.0, 1.0);

    let phrase = 0.5 + 0.5 * (beat * std::f64::consts::PI * 0.5 - 0.6).sin();
    let chord_pulse = (-(beat_frac - 0.5).powi(2) * 28.0).exp() * 0.32;
    let mid = (0.24 + 0.36 * phrase + chord_pulse).clamp(0.0, 1.0);

    let hat = (-half_frac * 12.0).exp() * 0.45;
    let shimmer = 0.16 + 0.18 * (0.5 + 0.5 * (time * 5.2 + 0.9).sin()).powi(2);
    let high = (shimmer + hat).clamp(0.0, 1.0);

    let rms = (0.42 * bass + 0.36 * mid + 0.22 * high).clamp(0.0, 1.0);
    AudioOrbBands {
        rms: rms as f32,
        bass: bass as f32,
        mid: mid as f32,
        high: high as f32,
    }
}

struct ProjectedPoint {
    x: f32,
    y: f32,
    z: f32,
    scale: f32,
}

struct RibbonItem {
    points: Vec<(f32, f32)>,
    avg_z: f32,
    color: Color,
    width_factor: f32,
    alpha_factor: f32,
}

struct PearlItem {
    x: f32,
    y: f32,
    z: f32,
    radius: f32,
    alpha: f32,
    bokeh: f32,
    color: Color,
}

fn stroke_arc(
    canvas: &mut Canvas2D,
    cx: f32,
    cy: f32,
    radius: f32,
    start_rad: f32,
    end_rad: f32,
    width: f32,
    color: Color,
) {
    const SEGMENTS: usize = 48;
    let mut pts = Vec::with_capacity(SEGMENTS + 1);
    for i in 0..=SEGMENTS {
        let u = i as f32 / SEGMENTS as f32;
        let ang = lerp_f32(start_rad, end_rad, u);
        pts.push((cx + radius * ang.cos(), cy + radius * ang.sin()));
    }
    canvas.draw_polyline(&pts, width, color, false, true);
}

struct AudioOrb3DContent {
    energy: Prop<f64>,
    spin_speed: Prop<f64>,
    cfg: Arc<RwLock<AudioOrbConfig>>,
    soundtrack: Arc<RwLock<Option<SoundtrackHandle>>>,
}

impl AudioOrb3DContent {
    fn sample_bands(&self, t: f64, use_live: bool) -> AudioOrbBands {
        let raw = match self.soundtrack.read().as_ref() {
            Some(handle) => {
                let b = handle.bands(t);
                AudioOrbBands {
                    rms: b.rms.clamp(0.0, 1.0),
                    bass: b.bass.clamp(0.0, 1.0),
                    mid: b.mid.clamp(0.0, 1.0),
                    high: b.high.clamp(0.0, 1.0),
                }
            }
            None => evaluate_synthetic_pulse(t),
        };

        let reactivity = self.cfg.read().reactivity;
        let energy = eval_f64(&self.energy, t, use_live).max(0.0) as f32;
        let gain = (reactivity * energy).clamp(0.0, 2.5);
        if (gain - 1.0).abs() < 1e-6 {
            return raw;
        }
        AudioOrbBands {
            rms: (raw.rms * gain).clamp(0.0, 1.0),
            bass: (raw.bass * gain).clamp(0.0, 1.0),
            mid: (raw.mid * gain).clamp(0.0, 1.0),
            high: (raw.high * gain).clamp(0.0, 1.0),
        }
    }
}

impl NodeContent for AudioOrb3DContent {
    fn kind_name(&self) -> &'static str {
        "audioOrb3d"
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.energy.clone()),
            Arc::new(self.spin_speed.clone()),
        ]
    }

    fn dirty_hash(&self, _node: &Node3D, _t: f64, _use_live: bool) -> Option<u64> {
        // Live animated every frame.
        None
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        let width = canvas.width();
        let height = canvas.height();
        if width <= 0.0 || height <= 0.0 || !t.is_finite() {
            return;
        }

        let cfg = self.cfg.read().clone();
        let bands = self.sample_bands(t, use_live);
        let energy_val = eval_f64(&self.energy, t, use_live).max(0.0) as f32;
        let spin_val = eval_f64(&self.spin_speed, t, use_live) as f32;
        let t_f = t as f32;

        let cx = width * 0.5;
        let cy = height * 0.5;
        let max_fit_radius = width.min(height) * 0.3;
        let base_r = cfg.radius.min(max_fit_radius) * (1.0 + 0.12 * bands.bass);
        let focal = base_r * 4.2;

        let hue_shift = t_f * 0.08 + bands.mid * 0.14;
        let primary = sample_palette(&cfg.palette, hue_shift);
        let accent = sample_palette(&cfg.palette, hue_shift + 0.35);
        let warm = sample_palette(&cfg.palette, hue_shift + 0.72);

        canvas.save();

        // 1. Soft radial outer halo
        let halo_r = base_r * (1.72 + 0.28 * bands.rms);
        let halo_inner = (base_r * 0.35) / halo_r.max(1e-3);
        canvas.fill_radial_gradient_circle(
            cx,
            cy,
            halo_r,
            &[
                (halo_inner, with_alpha(primary, 0.24 + 0.22 * bands.rms)),
                (
                    lerp_f32(halo_inner, 1.0, 0.48),
                    with_alpha(accent, 0.14 + 0.14 * bands.mid),
                ),
                (
                    lerp_f32(halo_inner, 1.0, 0.78),
                    with_alpha(warm, 0.04 + 0.05 * bands.high),
                ),
                (1.0, Color::TRANSPARENT),
            ],
        );

        // 2. Hollow glowing interior cavity
        let cavity_r = base_r * 0.94;
        canvas.fill_radial_gradient_circle(
            cx,
            cy,
            cavity_r,
            &[
                (0.06, with_alpha(primary, 0.22 + 0.18 * bands.mid)),
                (0.46, Color::rgba(9, 11, 22, 0.84)),
                (0.84, with_alpha(accent, 0.26 + 0.18 * bands.bass)),
                (1.0, with_alpha(primary, 0.08)),
            ],
        );

        // 3D rotation
        let yaw = t_f * spin_val * 1.15;
        let pitch = 0.26 * (t_f * spin_val * 0.65).sin() + 0.16 * bands.mid;
        let roll = 0.12 * (t_f * spin_val * 0.42).cos();
        let (sin_y, cos_y) = yaw.sin_cos();
        let (sin_x, cos_x) = pitch.sin_cos();
        let (sin_z, cos_z) = roll.sin_cos();

        let project = |px: f32, py: f32, pz: f32| -> ProjectedPoint {
            let x1 = px * cos_y + pz * sin_y;
            let z1 = -px * sin_y + pz * cos_y;
            let y2 = py * cos_x - z1 * sin_x;
            let z2 = py * sin_x + z1 * cos_x;
            let x3 = x1 * cos_z - y2 * sin_z;
            let y3 = x1 * sin_z + y2 * cos_z;
            let persp = focal / (focal - z2).max(focal * 0.35);
            ProjectedPoint {
                x: cx + x3 * persp,
                y: cy + y3 * persp,
                z: z2,
                scale: persp,
            }
        };

        // 3. Depth-sorted spherical-harmonic ribbon meridians
        const SAMPLES_PER_RIBBON: usize = 36;
        let mut back_ribbons = Vec::new();
        let mut front_ribbons = Vec::new();

        for r in 0..cfg.ribbons {
            let u = r as f32 / cfg.ribbons as f32;
            let phi_base = u * TAU;
            let twist = 0.75 + 0.45 * bands.mid;
            let color = sample_palette(&cfg.palette, u + hue_shift);
            let mut pts = Vec::with_capacity(SAMPLES_PER_RIBBON + 1);
            let mut sum_z = 0.0_f32;

            for s in 0..=SAMPLES_PER_RIBBON {
                let v = s as f32 / SAMPLES_PER_RIBBON as f32;
                let theta = v * PI;
                let (sin_t, cos_t) = theta.sin_cos();

                let h_bass = (2.0 * theta + phi_base * 2.0 + t_f * 2.1).sin() * 0.13 * bands.bass;
                let h_mid = (3.0 * theta - phi_base * 3.0 + t_f * 3.4).cos() * 0.095 * bands.mid;
                let h_high = (5.0 * theta + phi_base * 4.0 - t_f * 5.2).sin() * 0.055 * bands.high;
                let harmonic = 1.0 + (h_bass + h_mid + h_high) * sin_t;

                let rad = base_r * harmonic;
                let phi =
                    phi_base + twist * cos_t + 0.25 * bands.mid * (theta * 2.0 + t_f * 2.4).sin();

                let sx = rad * sin_t * phi.cos();
                let sy = rad * cos_t;
                let sz = rad * sin_t * phi.sin();

                let proj = project(sx, sy, sz);
                pts.push((proj.x, proj.y));
                sum_z += proj.z;
            }

            let avg_z = sum_z / pts.len() as f32;
            let item = RibbonItem {
                points: pts,
                avg_z,
                color,
                width_factor: 1.35 + 1.45 * bands.rms + 0.65 * (u * TAU * 2.0 + t_f * 2.0).sin(),
                alpha_factor: 0.42 + 0.45 * energy_val.clamp(0.0, 1.4),
            };
            if avg_z < 0.0 {
                back_ribbons.push(item);
            } else {
                front_ribbons.push(item);
            }
        }
        back_ribbons.sort_by(|a, b| a.avg_z.total_cmp(&b.avg_z));
        front_ribbons.sort_by(|a, b| a.avg_z.total_cmp(&b.avg_z));

        // 4. Depth-sorted golden-angle bokeh pearls
        let mut back_pearls = Vec::new();
        let mut front_pearls = Vec::new();
        for p in 0..cfg.pearls {
            let frac = if cfg.pearls > 1 {
                p as f32 / (cfg.pearls - 1) as f32
            } else {
                0.5
            };
            let y_unit = (1.0 - 2.0 * frac).clamp(-1.0, 1.0);
            let orbit_tilt = y_unit.acos();
            let base_azimuth = p as f32 * GOLDEN_ANGLE;
            let orbit_speed = (0.35 + 0.55 * (p % 5) as f32 / 4.0)
                * if p % 2 == 0 { 1.0 } else { -0.82 };
            let az = base_azimuth + t_f * (spin_val * 0.85 + orbit_speed * 0.45);

            let band_pulse = match p % 3 {
                0 => bands.bass,
                1 => bands.mid,
                _ => bands.high,
            };
            let orbit_r =
                base_r * (1.12 + 0.36 * ((p as f32 * 0.618_033_9) % 1.0) + 0.18 * band_pulse);

            let px = orbit_r * orbit_tilt.sin() * az.cos();
            let py = orbit_r * orbit_tilt.cos() * 0.84 + (t_f * 2.2 + p as f32).sin() * base_r * 0.04;
            let pz = orbit_r * orbit_tilt.sin() * az.sin();

            let proj = project(px, py, pz);
            let depth_norm = ((proj.z + orbit_r) / (2.0 * orbit_r)).clamp(0.0, 1.0);
            let pearl_r = (2.2 + 3.4 * depth_norm + 2.4 * band_pulse) * proj.scale;
            let pearl = PearlItem {
                x: proj.x,
                y: proj.y,
                z: proj.z,
                radius: pearl_r,
                alpha: lerp_f32(0.18, 0.92, depth_norm) * (0.65 + 0.45 * bands.rms).clamp(0.25, 1.0),
                bokeh: lerp_f32(1.9, 1.0, depth_norm),
                color: sample_palette(&cfg.palette, frac + hue_shift * 1.15),
            };
            if proj.z < 0.0 {
                back_pearls.push(pearl);
            } else {
                front_pearls.push(pearl);
            }
        }
        back_pearls.sort_by(|a, b| a.z.total_cmp(&b.z));
        front_pearls.sort_by(|a, b| a.z.total_cmp(&b.z));

        let draw_pearl = |canvas: &mut Canvas2D, pearl: &PearlItem| {
            let outer_r = pearl.radius * (1.6 + pearl.bokeh * 0.55);
            canvas.fill_radial_gradient_circle(
                pearl.x,
                pearl.y,
                outer_r,
                &[
                    (0.0, with_alpha(Color::WHITE, pearl.alpha)),
                    (0.45, with_alpha(pearl.color, pearl.alpha * 0.85)),
                    (1.0, with_alpha(pearl.color, 0.0)),
                ],
            );
        };

        let draw_ribbon = |canvas: &mut Canvas2D, ribbon: &RibbonItem, is_front: bool| {
            let depth_norm = ((ribbon.avg_z + base_r) / (2.0 * base_r)).clamp(0.0, 1.0);
            let alpha = ribbon.alpha_factor
                * if is_front {
                    lerp_f32(0.55, 0.95, depth_norm)
                } else {
                    lerp_f32(0.16, 0.42, depth_norm)
                };
            let lw = (ribbon.width_factor * if is_front { 1.15 } else { 0.72 }).max(0.8);
            canvas.draw_polyline(&ribbon.points, lw, with_alpha(ribbon.color, alpha), false, true);
            if is_front {
                canvas.draw_polyline(
                    &ribbon.points,
                    (lw * 0.36).max(0.5),
                    with_alpha(Color::WHITE, alpha * 0.34),
                    false,
                    true,
                );
            }
        };

        for pearl in &back_pearls {
            draw_pearl(canvas, pearl);
        }
        for ribbon in &back_ribbons {
            draw_ribbon(canvas, ribbon, false);
        }

        // Front ribbons + Fresnel rim + specular arc + front pearls in additive mode
        canvas.set_blend_mode(BlendMode::Lighter);
        for ribbon in &front_ribbons {
            draw_ribbon(canvas, ribbon, true);
        }

        // 5. Crisp luminous Fresnel optical rim
        let rim_outer = base_r * 1.035;
        canvas.fill_radial_gradient_circle(
            cx,
            cy,
            rim_outer,
            &[
                (0.74 * base_r / rim_outer, Color::TRANSPARENT),
                (
                    lerp_f32(0.74 * base_r / rim_outer, 1.0, 0.68),
                    with_alpha(primary, 0.14 + 0.18 * bands.mid),
                ),
                (
                    lerp_f32(0.74 * base_r / rim_outer, 1.0, 0.90),
                    with_alpha(accent, 0.56 + 0.32 * bands.rms),
                ),
                (
                    lerp_f32(0.74 * base_r / rim_outer, 1.0, 0.97),
                    with_alpha(Color::WHITE, 0.55 + 0.35 * bands.high),
                ),
                (1.0, Color::TRANSPARENT),
            ],
        );

        // 6. Specular rim arc
        let spec_start = -PI * 0.72 + (t_f * 0.7).sin() * 0.25;
        let spec_end = spec_start + PI * (0.48 + 0.16 * bands.high);
        stroke_arc(
            canvas,
            cx,
            cy,
            base_r * 0.985,
            spec_start,
            spec_end,
            2.2 + 1.4 * bands.rms,
            with_alpha(Color::WHITE, 0.45 + 0.35 * bands.high),
        );

        for pearl in &front_pearls {
            draw_pearl(canvas, pearl);
        }

        canvas.restore();
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Typed handle for an analytical 3D audio-reactive orb.
#[derive(Clone)]
pub struct AudioOrb3D {
    pub node: Node3D,
    pub energy: Prop<f64>,
    pub spin_speed: Prop<f64>,
    cfg: Arc<RwLock<AudioOrbConfig>>,
    soundtrack: Arc<RwLock<Option<SoundtrackHandle>>>,
}

impl_node_builders!(AudioOrb3D);

impl Default for AudioOrb3D {
    fn default() -> Self {
        Self::new()
    }
}

impl AudioOrb3D {
    pub fn new() -> Self {
        let energy = Prop::new(1.0);
        let spin_speed = Prop::new(0.45);
        let cfg = Arc::new(RwLock::new(AudioOrbConfig::default()));
        let soundtrack = Arc::new(RwLock::new(None));
        let default_size = (150.0_f64 * 4.8).ceil();
        let content = AudioOrb3DContent {
            energy: energy.clone(),
            spin_speed: spin_speed.clone(),
            cfg: Arc::clone(&cfg),
            soundtrack: Arc::clone(&soundtrack),
        };
        let node = Node3D::new(content)
            .size(default_size, default_size)
            .bloom_boost(0.65)
            .cast_shadow(false);
        Self {
            node,
            energy,
            spin_speed,
            cfg,
            soundtrack,
        }
    }

    pub fn radius(self, radius: f32) -> Self {
        let r = radius.max(24.0);
        self.cfg.write().radius = r;
        let sz = (r as f64 * 4.8).ceil();
        self.node.width.set_initial(sz);
        self.node.height.set_initial(sz);
        self
    }

    pub fn palette(self, colors: impl IntoIterator<Item = impl Into<Color>>) -> Self {
        let list: Vec<Color> = colors.into_iter().map(Into::into).collect();
        if !list.is_empty() {
            self.cfg.write().palette = list;
        }
        self
    }

    pub fn ribbons(self, count: usize) -> Self {
        self.cfg.write().ribbons = count.clamp(8, 64);
        self
    }

    pub fn pearls(self, count: usize) -> Self {
        self.cfg.write().pearls = count.clamp(0, 160);
        self
    }

    pub fn reactivity(self, reactivity: f32) -> Self {
        self.cfg.write().reactivity = reactivity.max(0.0);
        self
    }

    pub fn initial_energy(self, energy: f64) -> Self {
        self.energy.set_initial(energy);
        self
    }

    pub fn initial_spin_speed(self, spin_speed: f64) -> Self {
        self.spin_speed.set_initial(spin_speed);
        self
    }

    pub fn soundtrack(self, handle: Option<SoundtrackHandle>) -> Self {
        *self.soundtrack.write() = handle;
        self
    }

    pub fn set_soundtrack(&self, handle: Option<SoundtrackHandle>) {
        *self.soundtrack.write() = handle;
    }

    pub fn bind_soundtrack(self, stage: &Stage) -> Self {
        *self.soundtrack.write() = stage.soundtrack();
        self
    }

    /// Samples normalized `[0..1]` audio bands (`rms`, `bass`, `mid`, `high`) at scene time `t`.
    pub fn sample_bands(&self, t: f64) -> AudioOrbBands {
        let raw = match self.soundtrack.read().as_ref() {
            Some(handle) => {
                let b = handle.bands(t);
                AudioOrbBands {
                    rms: b.rms.clamp(0.0, 1.0),
                    bass: b.bass.clamp(0.0, 1.0),
                    mid: b.mid.clamp(0.0, 1.0),
                    high: b.high.clamp(0.0, 1.0),
                }
            }
            None => evaluate_synthetic_pulse(t),
        };
        let gain = (self.cfg.read().reactivity * self.energy.at(t).max(0.0) as f32).clamp(0.0, 2.5);
        AudioOrbBands {
            rms: (raw.rms * gain).clamp(0.0, 1.0),
            bass: (raw.bass * gain).clamp(0.0, 1.0),
            mid: (raw.mid * gain).clamp(0.0, 1.0),
            high: (raw.high * gain).clamp(0.0, 1.0),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::soundtrack::{Soundtrack, SoundtrackOptions};
    use std::f64::consts::PI as PI64;

    #[test]
    fn synthetic_pulse_is_deterministic_and_bounded() {
        let a = evaluate_synthetic_pulse(0.0);
        let b = evaluate_synthetic_pulse(0.0);
        assert_eq!(a, b);
        assert!(a.bass > 0.7, "expected kick on beat 0, got {a:?}");
        for step in 0..20 {
            let p = evaluate_synthetic_pulse(step as f64 * 0.13);
            assert!((0.0..=1.0).contains(&p.rms));
            assert!((0.0..=1.0).contains(&p.bass));
            assert!((0.0..=1.0).contains(&p.mid));
            assert!((0.0..=1.0).contains(&p.high));
        }
    }

    #[test]
    fn reads_soundtrack_fft_bands_and_renders_orb() {
        let sr = 48_000;
        let pcm: Vec<f32> = (0..(sr / 2))
            .map(|i| ((2.0 * PI64 * 80.0 * i as f64) / sr as f64).sin() as f32 * 0.8)
            .collect();
        let track = Arc::new(Soundtrack::from_pcm(pcm, None, sr, SoundtrackOptions::default()));

        let orb = AudioOrb3D::new().radius(80.0).ribbons(16).pearls(24).soundtrack(Some(track));
        let bands = orb.sample_bands(0.25);
        assert!(bands.bass > 0.8, "expected dominant bass FFT band, got {bands:?}");
        assert!(bands.high < 0.15, "expected minimal high bleed, got {bands:?}");

        let mut canvas = Canvas2D::new(320.0, 320.0, 1.0);
        orb.content().render_surface(&orb, &mut canvas, 0.25, false);
        let glowing = canvas
            .as_premul_rgba()
            .chunks_exact(4)
            .filter(|p| p[3] > 80 && (p[0] > 60 || p[1] > 60 || p[2] > 60))
            .count();
        assert!(glowing > 5_000, "expected luminous orb pixels, got {glowing}");
    }
}
