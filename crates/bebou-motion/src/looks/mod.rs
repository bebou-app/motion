//! WebGPU post-process Looks (`SpatialGlass`, `MacroScreen`, `Dither`, `Ascii`, `Halftone`, `Pixel`)
//! and their 16-byte-aligned `bytemuck::Pod` uniform structs matching `shaders/look_*.wgsl`.

use std::sync::Arc;

use bytemuck::{Pod, Zeroable};

use crate::math::{Color, Ease};
use crate::reactive::{Action, AnyProp, Prop, PropValue, action_chain};
use crate::units::DurationExt;

/// Highlight roll-off tone-mapping mode used by optical HDR looks.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum ToneMapMode {
    None = 0,
    #[default]
    Agx = 1,
    Aces = 2,
}

impl ToneMapMode {
    #[inline]
    pub const fn as_f32(self) -> f32 {
        self as u32 as f32
    }
}

/// Discriminant for all supported WebGPU post-process looks.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum LookKind {
    SpatialGlass,
    MacroScreen,
    Dither,
    Ascii,
    Halftone,
    Pixel,
}

/// Unified stage post-process look handle.
#[derive(Clone)]
pub enum Look {
    SpatialGlass(SpatialGlassLook),
    MacroScreen(MacroScreenLook),
    Dither(DitherLook),
    Ascii(AsciiLook),
    Halftone(HalftoneLook),
    Pixel(PixelLook),
}

impl Look {
    #[inline]
    pub fn kind(&self) -> LookKind {
        match self {
            Look::SpatialGlass(_) => LookKind::SpatialGlass,
            Look::MacroScreen(_) => LookKind::MacroScreen,
            Look::Dither(_) => LookKind::Dither,
            Look::Ascii(_) => LookKind::Ascii,
            Look::Halftone(_) => LookKind::Halftone,
            Look::Pixel(_) => LookKind::Pixel,
        }
    }

    /// Returns `true` for stylized non-photorealistic looks (`Dither`, `Ascii`, `Halftone`, `Pixel`).
    #[inline]
    pub fn is_stylized(&self) -> bool {
        !matches!(self, Look::SpatialGlass(_) | Look::MacroScreen(_))
    }

    /// Evaluates the look's master blend factor `mix` (`0.0..=1.0`) at time `t`.
    pub fn mix_at(&self, t: f64, use_live: bool) -> f64 {
        let prop = match self {
            Look::SpatialGlass(l) => &l.mix,
            Look::MacroScreen(l) => &l.mix,
            Look::Dither(l) => &l.mix,
            Look::Ascii(l) => &l.mix,
            Look::Halftone(l) => &l.mix,
            Look::Pixel(l) => &l.mix,
        };
        eval_prop(prop, t, use_live).clamp(0.0, 1.0)
    }

    /// Collects all reactive properties owned by this look for stage compilation/seeking.
    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        match self {
            Look::SpatialGlass(l) => l.all_props(),
            Look::MacroScreen(l) => l.all_props(),
            Look::Dither(l) => l.all_props(),
            Look::Ascii(l) => l.all_props(),
            Look::Halftone(l) => l.all_props(),
            Look::Pixel(l) => l.all_props(),
        }
    }
}

impl From<SpatialGlassLook> for Look {
    fn from(v: SpatialGlassLook) -> Self {
        Look::SpatialGlass(v)
    }
}

impl From<MacroScreenLook> for Look {
    fn from(v: MacroScreenLook) -> Self {
        Look::MacroScreen(v)
    }
}

impl From<DitherLook> for Look {
    fn from(v: DitherLook) -> Self {
        Look::Dither(v)
    }
}

impl From<AsciiLook> for Look {
    fn from(v: AsciiLook) -> Self {
        Look::Ascii(v)
    }
}

impl From<HalftoneLook> for Look {
    fn from(v: HalftoneLook) -> Self {
        Look::Halftone(v)
    }
}

impl From<PixelLook> for Look {
    fn from(v: PixelLook) -> Self {
        Look::Pixel(v)
    }
}

#[inline]
fn eval_prop<T: crate::reactive::PropValue>(prop: &Prop<T>, t: f64, use_live: bool) -> T {
    if use_live { prop.value() } else { prop.at(t) }
}

#[inline]
fn finite_or(v: f64, fallback: f64) -> f64 {
    if v.is_finite() { v } else { fallback }
}

#[inline]
fn any_prop<T: PropValue>(prop: &Prop<T>) -> Arc<dyn AnyProp> {
    Arc::new(prop.clone())
}

// ---------------------------------------------------------------------------
// 1. SpatialGlassLook
// ---------------------------------------------------------------------------

/// 64-byte uniform buffer matching `SpatialGlassUniforms` in `look_spatial_glass.wgsl`.
///
/// Layout:
/// - `g0`: `(mix, ior, roughness, rimSpecular)`
/// - `g1`: `(bloomIntensity, bloomThreshold, bloomRadius, edgeChromatic)`
/// - `g2`: `(anamorphicStreak, frameIndex, toneMapMode, timeSec)`
/// - `g3`: `(tintR_lin, tintG_lin, tintB_lin, 0)`
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct SpatialGlassUniforms {
    pub g0: [f32; 4],
    pub g1: [f32; 4],
    pub g2: [f32; 4],
    pub g3: [f32; 4],
}

/// Spatial Cinema Glass & physical HDR optics look.
#[derive(Clone)]
pub struct SpatialGlassLook {
    pub mix: Prop<f64>,
    pub ior: Prop<f64>,
    pub roughness: Prop<f64>,
    pub tint: Prop<Color>,
    pub rim_specular: Prop<f64>,
    pub bloom_intensity: Prop<f64>,
    pub bloom_threshold: Prop<f64>,
    pub bloom_radius: Prop<f64>,
    pub edge_chromatic: Prop<f64>,
    pub anamorphic_streak: Prop<f64>,
}

impl Default for SpatialGlassLook {
    fn default() -> Self {
        Self {
            mix: Prop::new(1.0),
            ior: Prop::new(1.12),
            roughness: Prop::new(0.35),
            tint: Prop::new(Color::rgb(0xFF, 0xFF, 0xFF)),
            rim_specular: Prop::new(0.65),
            bloom_intensity: Prop::new(0.42),
            bloom_threshold: Prop::new(0.94),
            bloom_radius: Prop::new(1.0),
            edge_chromatic: Prop::new(0.18),
            anamorphic_streak: Prop::new(0.0),
        }
    }
}

impl SpatialGlassLook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn mix(mut self, mix: f64) -> Self {
        self.mix = Prop::new(mix);
        self
    }

    pub fn ior(mut self, ior: f64) -> Self {
        self.ior = Prop::new(ior);
        self
    }

    pub fn roughness(mut self, roughness: f64) -> Self {
        self.roughness = Prop::new(roughness);
        self
    }

    pub fn tint(mut self, tint: Color) -> Self {
        self.tint = Prop::new(tint);
        self
    }

    pub fn rim_specular(mut self, rim_specular: f64) -> Self {
        self.rim_specular = Prop::new(rim_specular);
        self
    }

    pub fn bloom(mut self, intensity: f64, threshold: f64, radius: f64) -> Self {
        self.bloom_intensity = Prop::new(intensity);
        self.bloom_threshold = Prop::new(threshold);
        self.bloom_radius = Prop::new(radius);
        self
    }

    pub fn bloom_intensity(mut self, intensity: f64) -> Self {
        self.bloom_intensity = Prop::new(intensity);
        self
    }

    pub fn bloom_threshold(mut self, threshold: f64) -> Self {
        self.bloom_threshold = Prop::new(threshold);
        self
    }

    pub fn bloom_radius(mut self, radius: f64) -> Self {
        self.bloom_radius = Prop::new(radius);
        self
    }

    pub fn edge_chromatic(mut self, edge_chromatic: f64) -> Self {
        self.edge_chromatic = Prop::new(edge_chromatic);
        self
    }

    pub fn anamorphic_streak(mut self, anamorphic_streak: f64) -> Self {
        self.anamorphic_streak = Prop::new(anamorphic_streak);
        self
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            any_prop(&self.mix),
            any_prop(&self.ior),
            any_prop(&self.roughness),
            any_prop(&self.tint),
            any_prop(&self.rim_specular),
            any_prop(&self.bloom_intensity),
            any_prop(&self.bloom_threshold),
            any_prop(&self.bloom_radius),
            any_prop(&self.edge_chromatic),
            any_prop(&self.anamorphic_streak),
        ]
    }

    pub fn pack(
        &self,
        t: f64,
        use_live: bool,
        frame_index: u32,
        tone_map: ToneMapMode,
    ) -> SpatialGlassUniforms {
        let tint = eval_prop(&self.tint, t, use_live);
        SpatialGlassUniforms {
            g0: [
                eval_prop(&self.mix, t, use_live).clamp(0.0, 1.0) as f32,
                eval_prop(&self.ior, t, use_live).clamp(1.0, 2.5) as f32,
                eval_prop(&self.roughness, t, use_live).clamp(0.0, 1.0) as f32,
                eval_prop(&self.rim_specular, t, use_live).clamp(0.0, 2.0) as f32,
            ],
            g1: [
                eval_prop(&self.bloom_intensity, t, use_live).clamp(0.0, 4.0) as f32,
                eval_prop(&self.bloom_threshold, t, use_live).clamp(0.1, 4.0) as f32,
                eval_prop(&self.bloom_radius, t, use_live).clamp(0.1, 4.0) as f32,
                eval_prop(&self.edge_chromatic, t, use_live).clamp(0.0, 2.0) as f32,
            ],
            g2: [
                eval_prop(&self.anamorphic_streak, t, use_live).clamp(0.0, 3.0) as f32,
                frame_index as f32,
                tone_map.as_f32(),
                finite_or(t, 0.0) as f32,
            ],
            g3: {
                let [tr, tg, tb] = tint.to_linear_rgb();
                [tr, tg, tb, 0.0]
            },
        }
    }
}

// ---------------------------------------------------------------------------
// 2. MacroScreenLook
// ---------------------------------------------------------------------------

/// 80-byte uniform buffer matching `MacroScreenUniforms` in `look_macro_screen.wgsl`.
///
/// Layout:
/// - `m0`: `(mix, glitch, ambientTear, glitchRgbSplit)`
/// - `m1`: `(bloomIntensity, bloomThreshold, bloomRadius, anamorphicStreak)`
/// - `m2`: `(chromaticAberration, vignette, grain, toneMapMode)`
/// - `m3`: `(tintR_lin, tintG_lin, tintB_lin, timeSec)`
/// - `m4`: `(outWidth, outHeight, frameIndex, 0)`
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct MacroScreenUniforms {
    pub m0: [f32; 4],
    pub m1: [f32; 4],
    pub m2: [f32; 4],
    pub m3: [f32; 4],
    pub m4: [f32; 4],
}

/// Macro OLED / cinema camera look with slit-scan glitch bursts, halation, vignette, and grain.
#[derive(Clone)]
pub struct MacroScreenLook {
    pub mix: Prop<f64>,
    pub glitch: Prop<f64>,
    pub ambient_tear: Prop<f64>,
    pub glitch_rgb_split: Prop<f64>,
    pub bloom_intensity: Prop<f64>,
    pub bloom_threshold: Prop<f64>,
    pub bloom_radius: Prop<f64>,
    pub anamorphic_streak: Prop<f64>,
    pub chromatic_aberration: Prop<f64>,
    pub vignette: Prop<f64>,
    pub grain: Prop<f64>,
    pub halation_tint: Prop<Color>,
}

impl Default for MacroScreenLook {
    fn default() -> Self {
        Self {
            mix: Prop::new(1.0),
            glitch: Prop::new(0.0),
            ambient_tear: Prop::new(0.14),
            glitch_rgb_split: Prop::new(0.85),
            bloom_intensity: Prop::new(0.52),
            bloom_threshold: Prop::new(0.52),
            bloom_radius: Prop::new(1.35),
            anamorphic_streak: Prop::new(0.28),
            chromatic_aberration: Prop::new(0.45),
            vignette: Prop::new(0.78),
            grain: Prop::new(0.038),
            halation_tint: Prop::new(Color::rgb(0x93, 0xC5, 0xFD)),
        }
    }
}

impl MacroScreenLook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn mix(mut self, mix: f64) -> Self {
        self.mix = Prop::new(mix);
        self
    }

    pub fn glitch(mut self, glitch: f64) -> Self {
        self.glitch = Prop::new(glitch);
        self
    }

    pub fn ambient_tear(mut self, ambient_tear: f64) -> Self {
        self.ambient_tear = Prop::new(ambient_tear);
        self
    }

    pub fn glitch_rgb_split(mut self, glitch_rgb_split: f64) -> Self {
        self.glitch_rgb_split = Prop::new(glitch_rgb_split);
        self
    }

    pub fn bloom(mut self, intensity: f64, threshold: f64, radius: f64) -> Self {
        self.bloom_intensity = Prop::new(intensity);
        self.bloom_threshold = Prop::new(threshold);
        self.bloom_radius = Prop::new(radius);
        self
    }

    pub fn bloom_intensity(mut self, intensity: f64) -> Self {
        self.bloom_intensity = Prop::new(intensity);
        self
    }

    pub fn bloom_threshold(mut self, threshold: f64) -> Self {
        self.bloom_threshold = Prop::new(threshold);
        self
    }

    pub fn bloom_radius(mut self, radius: f64) -> Self {
        self.bloom_radius = Prop::new(radius);
        self
    }

    pub fn anamorphic_streak(mut self, anamorphic_streak: f64) -> Self {
        self.anamorphic_streak = Prop::new(anamorphic_streak);
        self
    }

    pub fn chromatic_aberration(mut self, chromatic_aberration: f64) -> Self {
        self.chromatic_aberration = Prop::new(chromatic_aberration);
        self
    }

    pub fn vignette(mut self, vignette: f64) -> Self {
        self.vignette = Prop::new(vignette);
        self
    }

    pub fn grain(mut self, grain: f64) -> Self {
        self.grain = Prop::new(grain);
        self
    }

    pub fn halation_tint(mut self, tint: Color) -> Self {
        self.halation_tint = Prop::new(tint);
        self
    }

    /// Declarative timeline action spiking `glitch` (`0 -> peak -> 0`) for whip/cut transitions.
    pub fn pulse_glitch(&self, peak: f64, attack: f64, hold: f64, decay: f64) -> Action {
        let peak = peak.clamp(0.0, 1.0);
        let attack = attack.max(0.01);
        let hold = hold.max(0.0);
        let decay = decay.max(0.02);

        let mut steps = Vec::with_capacity(3);
        steps.push(self.glitch.to(peak, attack.s().ease(Ease::OutCubic)));
        if hold > 0.0 {
            steps.push(Action::Wait(hold));
        }
        steps.push(self.glitch.to(0.0, decay.s().ease(Ease::OutExpo)));
        action_chain(steps)
    }

    /// Convenience pulse matching the TypeScript default (`peak=0.95, attack=0.07, hold=0.04, decay=0.24`).
    pub fn pulse_glitch_default(&self) -> Action {
        self.pulse_glitch(0.95, 0.07, 0.04, 0.24)
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            any_prop(&self.mix),
            any_prop(&self.glitch),
            any_prop(&self.ambient_tear),
            any_prop(&self.glitch_rgb_split),
            any_prop(&self.bloom_intensity),
            any_prop(&self.bloom_threshold),
            any_prop(&self.bloom_radius),
            any_prop(&self.anamorphic_streak),
            any_prop(&self.chromatic_aberration),
            any_prop(&self.vignette),
            any_prop(&self.grain),
            any_prop(&self.halation_tint),
        ]
    }

    pub fn pack(
        &self,
        out_w: u32,
        out_h: u32,
        t: f64,
        use_live: bool,
        frame_index: u32,
        tone_map: ToneMapMode,
    ) -> MacroScreenUniforms {
        let tint = eval_prop(&self.halation_tint, t, use_live);
        MacroScreenUniforms {
            m0: [
                eval_prop(&self.mix, t, use_live).clamp(0.0, 1.0) as f32,
                eval_prop(&self.glitch, t, use_live).clamp(0.0, 1.0) as f32,
                eval_prop(&self.ambient_tear, t, use_live).clamp(0.0, 1.0) as f32,
                eval_prop(&self.glitch_rgb_split, t, use_live).clamp(0.0, 1.5) as f32,
            ],
            m1: [
                eval_prop(&self.bloom_intensity, t, use_live).clamp(0.0, 3.0) as f32,
                eval_prop(&self.bloom_threshold, t, use_live).clamp(0.1, 3.0) as f32,
                eval_prop(&self.bloom_radius, t, use_live).clamp(0.2, 4.0) as f32,
                eval_prop(&self.anamorphic_streak, t, use_live).clamp(0.0, 2.0) as f32,
            ],
            m2: [
                eval_prop(&self.chromatic_aberration, t, use_live).clamp(0.0, 2.0) as f32,
                eval_prop(&self.vignette, t, use_live).clamp(0.0, 1.5) as f32,
                eval_prop(&self.grain, t, use_live).clamp(0.0, 0.3) as f32,
                tone_map.as_f32(),
            ],
            m3: {
                let [tr, tg, tb] = tint.to_linear_rgb();
                [tr, tg, tb, finite_or(t, 0.0) as f32]
            },
            m4: [
                out_w.max(1) as f32,
                out_h.max(1) as f32,
                frame_index as f32,
                0.0,
            ],
        }
    }
}

// ---------------------------------------------------------------------------
// 3. DitherLook
// ---------------------------------------------------------------------------

/// Ordered dither matrix or spatial blue-noise mode.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum DitherMode {
    Bayer2 = 0,
    #[default]
    Bayer4 = 1,
    Bayer8 = 2,
    BlueNoise = 3,
}

impl DitherMode {
    #[inline]
    pub const fn as_f32(self) -> f32 {
        self as u32 as f32
    }
}

/// Curated 2–4 color dither palette presets or custom sRGB stops.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum DitherPalette {
    #[default]
    Mac1Bit,
    NothingRed,
    Blueprint,
    PaperInk,
    Custom(Vec<Color>),
}

impl DitherPalette {
    /// Returns the resolved 2–4 sRGB palette colors (falls back to `Mac1Bit` if custom has < 2 stops).
    pub fn colors(&self) -> Vec<Color> {
        match self {
            DitherPalette::Mac1Bit => {
                vec![Color::rgb(0x09, 0x09, 0x0B), Color::rgb(0xF8, 0xFA, 0xFC)]
            }
            DitherPalette::NothingRed => vec![
                Color::rgb(0x09, 0x09, 0x0B),
                Color::rgb(0xF5, 0xF5, 0xF7),
                Color::rgb(0xEF, 0x44, 0x44),
            ],
            DitherPalette::Blueprint => vec![
                Color::rgb(0x0B, 0x19, 0x2C),
                Color::rgb(0x1E, 0x3A, 0x8A),
                Color::rgb(0x93, 0xC5, 0xFD),
                Color::rgb(0xF8, 0xFA, 0xFC),
            ],
            DitherPalette::PaperInk => vec![
                Color::rgb(0x18, 0x18, 0x1B),
                Color::rgb(0x71, 0x71, 0x7A),
                Color::rgb(0xE4, 0xE4, 0xE7),
                Color::rgb(0xFA, 0xF9, 0xF6),
            ],
            DitherPalette::Custom(list) if list.len() >= 2 => {
                list.iter().take(4).copied().collect()
            }
            DitherPalette::Custom(_) => {
                vec![Color::rgb(0x09, 0x09, 0x0B), Color::rgb(0xF8, 0xFA, 0xFC)]
            }
        }
    }
}

/// 112-byte uniform buffer matching `DitherUniforms` in `look_dither.wgsl`.
///
/// Layout:
/// - `d0`: `(width, height, cellSize, mix)`
/// - `d1`: `(modeIndex, paletteCount, contrast, frameIndex)`
/// - `d2`: `(timeSec, 0, 0, 0)`
/// - `c0..c3`: 4 sRGB palette colors `(r, g, b, 1)`
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct DitherUniforms {
    pub d0: [f32; 4],
    pub d1: [f32; 4],
    pub d2: [f32; 4],
    pub c0: [f32; 4],
    pub c1: [f32; 4],
    pub c2: [f32; 4],
    pub c3: [f32; 4],
}

/// Resolution-locked screen-space Bayer / blue-noise ordered dither look.
#[derive(Clone)]
pub struct DitherLook {
    pub mode: DitherMode,
    pub palette: DitherPalette,
    pub mix: Prop<f64>,
    pub cell_size: Prop<f64>,
    pub contrast: Prop<f64>,
}

impl Default for DitherLook {
    fn default() -> Self {
        Self {
            mode: DitherMode::Bayer4,
            palette: DitherPalette::Mac1Bit,
            mix: Prop::new(1.0),
            cell_size: Prop::new(2.0),
            contrast: Prop::new(1.05),
        }
    }
}

impl DitherLook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn mode(mut self, mode: DitherMode) -> Self {
        self.mode = mode;
        self
    }

    pub fn palette(mut self, palette: DitherPalette) -> Self {
        self.palette = palette;
        self
    }

    pub fn mix(mut self, mix: f64) -> Self {
        self.mix = Prop::new(mix);
        self
    }

    pub fn cell_size(mut self, cell_size: f64) -> Self {
        self.cell_size = Prop::new(cell_size);
        self
    }

    pub fn contrast(mut self, contrast: f64) -> Self {
        self.contrast = Prop::new(contrast);
        self
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            any_prop(&self.mix),
            any_prop(&self.cell_size),
            any_prop(&self.contrast),
        ]
    }

    pub fn pack(
        &self,
        out_w: u32,
        out_h: u32,
        t: f64,
        use_live: bool,
        frame_index: u32,
    ) -> DitherUniforms {
        let colors = self.palette.colors();
        let count = colors.len().clamp(2, 4);
        let slot = |i: usize| -> [f32; 4] {
            let c = colors[i.min(count - 1)];
            [c.r, c.g, c.b, 1.0]
        };

        DitherUniforms {
            d0: [
                out_w.max(1) as f32,
                out_h.max(1) as f32,
                eval_prop(&self.cell_size, t, use_live).max(1.0) as f32,
                eval_prop(&self.mix, t, use_live).clamp(0.0, 1.0) as f32,
            ],
            d1: [
                self.mode.as_f32(),
                count as f32,
                eval_prop(&self.contrast, t, use_live).clamp(0.25, 3.0) as f32,
                frame_index as f32,
            ],
            d2: [finite_or(t, 0.0) as f32, 0.0, 0.0, 0.0],
            c0: slot(0),
            c1: slot(1),
            c2: slot(2),
            c3: slot(3),
        }
    }
}

#[inline]
fn bayer2_bit(x: u32, y: u32) -> u32 {
    (((x & 1) ^ (y & 1)) << 1) | (y & 1)
}

/// Pure deterministic ordered-dither threshold in `[0, 1)` matching `look_dither.wgsl`.
pub fn evaluate_dither_threshold(x: i32, y: i32, mode: DitherMode) -> f32 {
    match mode {
        DitherMode::Bayer2 => {
            let mx = x.rem_euclid(2) as u32;
            let my = y.rem_euclid(2) as u32;
            (bayer2_bit(mx, my) as f32 + 0.5) / 4.0
        }
        DitherMode::Bayer4 => {
            let mx = x.rem_euclid(4) as u32;
            let my = y.rem_euclid(4) as u32;
            let v = bayer2_bit(mx >> 1, my >> 1) + 4 * bayer2_bit(mx, my);
            (v as f32 + 0.5) / 16.0
        }
        DitherMode::Bayer8 => {
            let mx = x.rem_euclid(8) as u32;
            let my = y.rem_euclid(8) as u32;
            let v = bayer2_bit(mx >> 2, my >> 2)
                + 4 * bayer2_bit(mx >> 1, my >> 1)
                + 16 * bayer2_bit(mx, my);
            (v as f32 + 0.5) / 64.0
        }
        DitherMode::BlueNoise => {
            let d = x as f64 * 0.06711056 + y as f64 * 0.00583715;
            let h = 52.9829189 * d.rem_euclid(1.0);
            h.rem_euclid(1.0) as f32
        }
    }
}

/// Pure CPU reference matching `look_dither.wgsl` mapping luminance `[0..1]` to a palette stop.
pub fn evaluate_dither_pixel(
    lum: f32,
    x: i32,
    y: i32,
    mode: DitherMode,
    palette: &DitherPalette,
) -> Color {
    let colors = palette.colors();
    let count = colors.len().clamp(2, 4);
    let levels = (count - 1) as f32;
    let threshold = evaluate_dither_threshold(x, y, mode);
    let dithered = (lum + (threshold - 0.5) / levels).clamp(0.0, 1.0);
    let idx = (dithered * levels + 0.5).floor().clamp(0.0, levels) as usize;
    colors[idx]
}

// ---------------------------------------------------------------------------
// 4. AsciiLook
// ---------------------------------------------------------------------------

/// Foreground coloring strategy for [`AsciiLook`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum AsciiColorMode {
    Mono = 0,
    #[default]
    Tinted = 1,
    Source = 2,
}

impl AsciiColorMode {
    #[inline]
    pub const fn as_f32(self) -> f32 {
        self as u32 as f32
    }
}

/// 64-byte uniform buffer matching `AsciiUniforms` in `look_ascii.wgsl`.
///
/// Layout:
/// - `a0`: `(width, height, cellSize, mix)`
/// - `a1`: `(edgeThreshold, colorModeIndex, frameIndex, timeSec)`
/// - `a2`: `(fgR, fgG, fgB, 1)` (sRGB)
/// - `a3`: `(bgR, bgG, bgB, 1)` (sRGB)
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct AsciiUniforms {
    pub a0: [f32; 4],
    pub a1: [f32; 4],
    pub a2: [f32; 4],
    pub a3: [f32; 4],
}

/// Edge-aligned 5x7 procedural bitmap ASCII glyph look with Sobel orientation switching.
#[derive(Clone)]
pub struct AsciiLook {
    pub color_mode: AsciiColorMode,
    pub cell_size: Prop<f64>,
    pub mix: Prop<f64>,
    pub edge_threshold: Prop<f64>,
    pub fg_color: Prop<Color>,
    pub bg_color: Prop<Color>,
}

impl Default for AsciiLook {
    fn default() -> Self {
        Self {
            color_mode: AsciiColorMode::Tinted,
            cell_size: Prop::new(10.0),
            mix: Prop::new(1.0),
            edge_threshold: Prop::new(0.18),
            fg_color: Prop::new(Color::rgb(0xF8, 0xFA, 0xFC)),
            bg_color: Prop::new(Color::rgb(0x09, 0x09, 0x0B)),
        }
    }
}

impl AsciiLook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn color_mode(mut self, mode: AsciiColorMode) -> Self {
        self.color_mode = mode;
        self
    }

    pub fn cell_size(mut self, cell_size: f64) -> Self {
        self.cell_size = Prop::new(cell_size);
        self
    }

    pub fn mix(mut self, mix: f64) -> Self {
        self.mix = Prop::new(mix);
        self
    }

    pub fn edge_threshold(mut self, edge_threshold: f64) -> Self {
        self.edge_threshold = Prop::new(edge_threshold);
        self
    }

    pub fn fg_color(mut self, color: Color) -> Self {
        self.fg_color = Prop::new(color);
        self
    }

    pub fn bg_color(mut self, color: Color) -> Self {
        self.bg_color = Prop::new(color);
        self
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            any_prop(&self.cell_size),
            any_prop(&self.mix),
            any_prop(&self.edge_threshold),
            any_prop(&self.fg_color),
            any_prop(&self.bg_color),
        ]
    }

    pub fn pack(
        &self,
        out_w: u32,
        out_h: u32,
        t: f64,
        use_live: bool,
        frame_index: u32,
    ) -> AsciiUniforms {
        let fg = eval_prop(&self.fg_color, t, use_live);
        let bg = eval_prop(&self.bg_color, t, use_live);
        AsciiUniforms {
            a0: [
                out_w.max(1) as f32,
                out_h.max(1) as f32,
                eval_prop(&self.cell_size, t, use_live).max(4.0) as f32,
                eval_prop(&self.mix, t, use_live).clamp(0.0, 1.0) as f32,
            ],
            a1: [
                eval_prop(&self.edge_threshold, t, use_live).clamp(0.01, 2.0) as f32,
                self.color_mode.as_f32(),
                frame_index as f32,
                finite_or(t, 0.0) as f32,
            ],
            a2: [fg.r, fg.g, fg.b, 1.0],
            a3: [bg.r, bg.g, bg.b, 1.0],
        }
    }
}

// ---------------------------------------------------------------------------
// 5. HalftoneLook
// ---------------------------------------------------------------------------

/// Dot coloring strategy for [`HalftoneLook`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum HalftoneColorMode {
    #[default]
    Duotone = 0,
    Source = 1,
}

impl HalftoneColorMode {
    #[inline]
    pub const fn as_f32(self) -> f32 {
        self as u32 as f32
    }
}

/// 64-byte uniform buffer matching `HalftoneUniforms` in `look_halftone.wgsl`.
///
/// Layout:
/// - `h0`: `(width, height, cellSize, angleRad)`
/// - `h1`: `(mix, colorModeIndex, frameIndex, timeSec)`
/// - `h2`: `(fgR, fgG, fgB, 1)` (sRGB)
/// - `h3`: `(bgR, bgG, bgB, 1)` (sRGB)
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct HalftoneUniforms {
    pub h0: [f32; 4],
    pub h1: [f32; 4],
    pub h2: [f32; 4],
    pub h3: [f32; 4],
}

/// Analytical rotated halftone dot-matrix screen look.
#[derive(Clone)]
pub struct HalftoneLook {
    pub color_mode: HalftoneColorMode,
    pub cell_size: Prop<f64>,
    pub angle: Prop<f64>,
    pub mix: Prop<f64>,
    pub fg_color: Prop<Color>,
    pub bg_color: Prop<Color>,
}

impl Default for HalftoneLook {
    fn default() -> Self {
        Self {
            color_mode: HalftoneColorMode::Duotone,
            cell_size: Prop::new(8.0),
            angle: Prop::new(30.0),
            mix: Prop::new(1.0),
            fg_color: Prop::new(Color::rgb(0x18, 0x18, 0x1B)),
            bg_color: Prop::new(Color::rgb(0xF5, 0xF5, 0xF7)),
        }
    }
}

impl HalftoneLook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn color_mode(mut self, mode: HalftoneColorMode) -> Self {
        self.color_mode = mode;
        self
    }

    pub fn cell_size(mut self, cell_size: f64) -> Self {
        self.cell_size = Prop::new(cell_size);
        self
    }

    pub fn angle(mut self, angle_deg: f64) -> Self {
        self.angle = Prop::new(angle_deg);
        self
    }

    pub fn mix(mut self, mix: f64) -> Self {
        self.mix = Prop::new(mix);
        self
    }

    pub fn fg_color(mut self, color: Color) -> Self {
        self.fg_color = Prop::new(color);
        self
    }

    pub fn bg_color(mut self, color: Color) -> Self {
        self.bg_color = Prop::new(color);
        self
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            any_prop(&self.cell_size),
            any_prop(&self.angle),
            any_prop(&self.mix),
            any_prop(&self.fg_color),
            any_prop(&self.bg_color),
        ]
    }

    pub fn pack(
        &self,
        out_w: u32,
        out_h: u32,
        t: f64,
        use_live: bool,
        frame_index: u32,
    ) -> HalftoneUniforms {
        let angle_deg = finite_or(eval_prop(&self.angle, t, use_live), 30.0);
        let fg = eval_prop(&self.fg_color, t, use_live);
        let bg = eval_prop(&self.bg_color, t, use_live);
        HalftoneUniforms {
            h0: [
                out_w.max(1) as f32,
                out_h.max(1) as f32,
                eval_prop(&self.cell_size, t, use_live).max(2.0) as f32,
                (angle_deg * (std::f64::consts::PI / 180.0)) as f32,
            ],
            h1: [
                eval_prop(&self.mix, t, use_live).clamp(0.0, 1.0) as f32,
                self.color_mode.as_f32(),
                frame_index as f32,
                finite_or(t, 0.0) as f32,
            ],
            h2: [fg.r, fg.g, fg.b, 1.0],
            h3: [bg.r, bg.g, bg.b, 1.0],
        }
    }
}

// ---------------------------------------------------------------------------
// 6. PixelLook
// ---------------------------------------------------------------------------

/// Retro hardware & phosphor luminance palette presets for [`PixelLook`].
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
#[repr(u32)]
pub enum PixelPalette {
    #[default]
    None = 0,
    Snes = 1,
    Pico8 = 2,
    Gameboy = 3,
    AmberP3 = 4,
    GreenP1 = 5,
}

impl PixelPalette {
    #[inline]
    pub const fn as_f32(self) -> f32 {
        self as u32 as f32
    }
}

pub const AMBER_P3_PALETTE: [Color; 4] = [
    Color::rgb(0x1A, 0x0A, 0x00),
    Color::rgb(0x8F, 0x42, 0x00),
    Color::rgb(0xFF, 0xB0, 0x00),
    Color::rgb(0xFF, 0xF0, 0xA8),
];

pub const GREEN_P1_PALETTE: [Color; 4] = [
    Color::rgb(0x04, 0x1A, 0x08),
    Color::rgb(0x14, 0x6E, 0x24),
    Color::rgb(0x33, 0xFF, 0x55),
    Color::rgb(0xC8, 0xFF, 0xD0),
];

pub const GAMEBOY_PALETTE: [Color; 4] = [
    Color::rgb(0x0F, 0x38, 0x0F),
    Color::rgb(0x30, 0x62, 0x30),
    Color::rgb(0x8B, 0xAC, 0x0F),
    Color::rgb(0x9B, 0xBC, 0x0F),
];

pub const PICO8_PALETTE: [Color; 16] = [
    Color::rgb(0x00, 0x00, 0x00),
    Color::rgb(0x1D, 0x2B, 0x53),
    Color::rgb(0x7E, 0x25, 0x53),
    Color::rgb(0x00, 0x87, 0x51),
    Color::rgb(0xAB, 0x52, 0x36),
    Color::rgb(0x5F, 0x57, 0x4F),
    Color::rgb(0xC2, 0xC3, 0xC7),
    Color::rgb(0xFF, 0xF1, 0xE8),
    Color::rgb(0xFF, 0x00, 0x4D),
    Color::rgb(0xFF, 0xA3, 0x00),
    Color::rgb(0xFF, 0xEC, 0x27),
    Color::rgb(0x00, 0xE4, 0x36),
    Color::rgb(0x29, 0xAD, 0xFF),
    Color::rgb(0x83, 0x76, 0x9C),
    Color::rgb(0xFF, 0x77, 0xA8),
    Color::rgb(0xFF, 0xCC, 0xAA),
];

/// Pure CPU reference for Rec.709 luminance-mapped phosphor/handheld stops.
pub fn map_luminance_palette(r: f32, g: f32, b: f32, stops: &[Color]) -> Color {
    if stops.is_empty() {
        return Color::rgb(0, 0, 0);
    }
    let lum =
        (0.2126 * r.clamp(0.0, 1.0) + 0.7152 * g.clamp(0.0, 1.0) + 0.0722 * b.clamp(0.0, 1.0))
            .clamp(0.0, 1.0);
    let idx = (lum * stops.len() as f32)
        .floor()
        .clamp(0.0, (stops.len() - 1) as f32) as usize;
    stops[idx]
}

/// Optional Sony PVM CRT stage settings for [`PixelLook`].
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct CrtOptions {
    pub enabled: bool,
    pub scanlines: f32,
    pub mask: f32,
    pub curvature: f32,
    pub bloom: f32,
}

impl CrtOptions {
    /// Default enabled Sony PVM CRT preset matching `pixelLook({ crt: true })`.
    pub const fn preset() -> Self {
        Self {
            enabled: true,
            scanlines: 0.42,
            mask: 0.35,
            curvature: 0.12,
            bloom: 0.28,
        }
    }

    pub fn resolved(&self) -> Self {
        if !self.enabled {
            return Self::default();
        }
        Self {
            enabled: true,
            scanlines: self.scanlines.clamp(0.0, 1.0),
            mask: self.mask.clamp(0.0, 1.0),
            curvature: self.curvature.clamp(0.0, 0.5),
            bloom: self.bloom.clamp(0.0, 1.5),
        }
    }
}

/// 64-byte uniform buffer matching `PixelUniforms` in `look_pixel.wgsl`.
///
/// Layout:
/// - `p0`: `(outWidth, outHeight, virtualW, virtualH)`
/// - `p1`: `(paletteIndex, outline, dither, mix)`
/// - `p2`: `(crtEnabled, scanlines, mask, curvature)`
/// - `p3`: `(crtBloom, frameIndex, timeSec, 0)`
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct PixelUniforms {
    pub p0: [f32; 4],
    pub p1: [f32; 4],
    pub p2: [f32; 4],
    pub p3: [f32; 4],
}

/// Pre-projected crisp low-resolution pixel & optional Sony PVM CRT look.
#[derive(Clone)]
pub struct PixelLook {
    pub virtual_height: u32,
    pub palette: PixelPalette,
    pub outline: Prop<f64>,
    pub dither: Prop<f64>,
    pub mix: Prop<f64>,
    pub crt: CrtOptions,
}

impl Default for PixelLook {
    fn default() -> Self {
        Self {
            virtual_height: 270,
            palette: PixelPalette::None,
            outline: Prop::new(0.25),
            dither: Prop::new(0.35),
            mix: Prop::new(1.0),
            crt: CrtOptions::default(),
        }
    }
}

impl PixelLook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn virtual_height(mut self, height: u32) -> Self {
        self.virtual_height = height.max(16);
        self
    }

    pub fn palette(mut self, palette: PixelPalette) -> Self {
        self.palette = palette;
        self
    }

    pub fn outline(mut self, outline: f64) -> Self {
        self.outline = Prop::new(outline);
        self
    }

    pub fn dither(mut self, dither: f64) -> Self {
        self.dither = Prop::new(dither);
        self
    }

    pub fn mix(mut self, mix: f64) -> Self {
        self.mix = Prop::new(mix);
        self
    }

    pub fn crt(mut self, crt: CrtOptions) -> Self {
        self.crt = crt.resolved();
        self
    }

    pub fn crt_enabled(mut self, enabled: bool) -> Self {
        self.crt = if enabled {
            CrtOptions::preset()
        } else {
            CrtOptions::default()
        };
        self
    }

    /// Computes exact integer-snapped virtual framebuffer dimensions (e.g. `1920x1080 -> 480x270`).
    pub fn virtual_size(&self, out_w: u32, out_h: u32) -> (u32, u32) {
        let ow = out_w.max(1) as f64;
        let oh = out_h.max(1) as f64;
        let vh = self.virtual_height.max(16);
        let vw = (vh as f64 * (ow / oh)).round().max(16.0) as u32;
        (vw, vh)
    }

    pub fn all_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            any_prop(&self.outline),
            any_prop(&self.dither),
            any_prop(&self.mix),
        ]
    }

    pub fn pack(
        &self,
        out_w: u32,
        out_h: u32,
        t: f64,
        use_live: bool,
        frame_index: u32,
    ) -> PixelUniforms {
        let ow = out_w.max(1);
        let oh = out_h.max(1);
        let (vw, vh) = self.virtual_size(ow, oh);
        let crt = self.crt.resolved();
        PixelUniforms {
            p0: [ow as f32, oh as f32, vw as f32, vh as f32],
            p1: [
                self.palette.as_f32(),
                eval_prop(&self.outline, t, use_live).clamp(0.0, 1.0) as f32,
                eval_prop(&self.dither, t, use_live).clamp(0.0, 1.0) as f32,
                eval_prop(&self.mix, t, use_live).clamp(0.0, 1.0) as f32,
            ],
            p2: [
                if crt.enabled { 1.0 } else { 0.0 },
                crt.scanlines,
                crt.mask,
                crt.curvature,
            ],
            p3: [crt.bloom, frame_index as f32, finite_or(t, 0.0) as f32, 0.0],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::mem::size_of;

    #[test]
    fn uniform_sizes_match_wgsl() {
        assert_eq!(size_of::<SpatialGlassUniforms>(), 64);
        assert_eq!(size_of::<MacroScreenUniforms>(), 80);
        assert_eq!(size_of::<DitherUniforms>(), 112);
        assert_eq!(size_of::<AsciiUniforms>(), 64);
        assert_eq!(size_of::<HalftoneUniforms>(), 64);
        assert_eq!(size_of::<PixelUniforms>(), 64);
    }

    #[test]
    fn defaults_and_stylized_classification() {
        let glass = SpatialGlassLook::default();
        assert_eq!(glass.all_props().len(), 10);
        let glass_look: Look = glass.into();
        assert_eq!(glass_look.kind(), LookKind::SpatialGlass);
        assert!(!glass_look.is_stylized());

        let macro_look: Look = MacroScreenLook::default().into();
        assert_eq!(macro_look.kind(), LookKind::MacroScreen);
        assert!(!macro_look.is_stylized());

        let dither = DitherLook::default();
        assert_eq!(dither.all_props().len(), 3);
        let dither_look: Look = dither.into();
        assert!(dither_look.is_stylized());

        let ascii = AsciiLook::default();
        assert_eq!(ascii.all_props().len(), 5);
        assert!(Look::from(ascii).is_stylized());

        let halftone = HalftoneLook::default();
        assert_eq!(halftone.all_props().len(), 5);
        assert!(Look::from(halftone).is_stylized());

        let pixel = PixelLook::default();
        assert_eq!(pixel.virtual_height, 270);
        assert_eq!(pixel.all_props().len(), 3);
        assert!(Look::from(pixel).is_stylized());
    }

    #[test]
    fn pixel_virtual_size_and_luminance_palettes() {
        let p270 = PixelLook::default().virtual_height(270);
        assert_eq!(p270.virtual_size(1920, 1080), (480, 270));
        assert_eq!(p270.virtual_size(1080, 1920), (152, 270));

        let p180 = PixelLook::default().virtual_height(180);
        assert_eq!(p180.virtual_size(1920, 1080), (320, 180));

        assert_eq!(
            map_luminance_palette(0.0, 0.0, 0.0, &AMBER_P3_PALETTE),
            AMBER_P3_PALETTE[0]
        );
        assert_eq!(
            map_luminance_palette(0.3, 0.3, 0.3, &AMBER_P3_PALETTE),
            AMBER_P3_PALETTE[1]
        );
        assert_eq!(
            map_luminance_palette(0.55, 0.55, 0.55, &AMBER_P3_PALETTE),
            AMBER_P3_PALETTE[2]
        );
        assert_eq!(
            map_luminance_palette(1.0, 1.0, 1.0, &AMBER_P3_PALETTE),
            AMBER_P3_PALETTE[3]
        );
        // Pure blue has Rec.709 lum 0.0722 -> darkest stop.
        assert_eq!(
            map_luminance_palette(0.0, 0.0, 1.0, &AMBER_P3_PALETTE),
            AMBER_P3_PALETTE[0]
        );
        // Pure green has Rec.709 lum 0.7152 -> bright-mid stop.
        assert_eq!(
            map_luminance_palette(0.0, 1.0, 0.0, &AMBER_P3_PALETTE),
            AMBER_P3_PALETTE[2]
        );
    }

    #[test]
    fn dither_thresholds_and_palettes() {
        let mut b2 = HashSet::new();
        for y in 0..2 {
            for x in 0..2 {
                let v = evaluate_dither_threshold(x, y, DitherMode::Bayer2);
                b2.insert(v.to_bits());
                assert_eq!(
                    evaluate_dither_threshold(x + 2, y + 2, DitherMode::Bayer2),
                    v
                );
            }
        }
        assert_eq!(b2.len(), 4);

        let mut b4 = HashSet::new();
        for y in 0..4 {
            for x in 0..4 {
                let v = evaluate_dither_threshold(x, y, DitherMode::Bayer4);
                b4.insert(v.to_bits());
                assert_eq!(
                    evaluate_dither_threshold(x + 4, y + 4, DitherMode::Bayer4),
                    v
                );
            }
        }
        assert_eq!(b4.len(), 16);

        let mut b8 = HashSet::new();
        for y in 0..8 {
            for x in 0..8 {
                let v = evaluate_dither_threshold(x, y, DitherMode::Bayer8);
                b8.insert(v.to_bits());
                assert_eq!(
                    evaluate_dither_threshold(x + 8, y + 8, DitherMode::Bayer8),
                    v
                );
            }
        }
        assert_eq!(b8.len(), 64);

        let bn = evaluate_dither_threshold(17, 42, DitherMode::BlueNoise);
        assert_eq!(bn, evaluate_dither_threshold(17, 42, DitherMode::BlueNoise));
        assert!((0.0..1.0).contains(&bn));

        assert_eq!(DitherPalette::Mac1Bit.colors().len(), 2);
        assert_eq!(DitherPalette::NothingRed.colors().len(), 3);
        assert_eq!(DitherPalette::Blueprint.colors().len(), 4);
        assert_eq!(DitherPalette::PaperInk.colors().len(), 4);
        // Custom palette with < 2 colors falls back to Mac1Bit.
        assert_eq!(
            DitherPalette::Custom(vec![Color::rgb(0, 0, 0)]).colors(),
            DitherPalette::Mac1Bit.colors()
        );

        let mac = DitherPalette::Mac1Bit;
        let mac_colors = mac.colors();
        let mut saw_dark = false;
        let mut saw_light = false;
        for y in 0..4 {
            for x in 0..4 {
                let c = evaluate_dither_pixel(0.5, x, y, DitherMode::Bayer4, &mac);
                if c == mac_colors[0] {
                    saw_dark = true;
                } else if c == mac_colors[1] {
                    saw_light = true;
                }
            }
        }
        assert!(saw_dark && saw_light);
    }

    #[test]
    fn pack_uniforms_are_finite_and_exact() {
        let glass = SpatialGlassLook::default().anamorphic_streak(0.4);
        let gu = glass.pack(1.25, false, 75, ToneMapMode::Agx);
        assert_eq!(gu.g0[0], 1.0);
        assert!((gu.g2[0] - 0.4).abs() < 1e-6);
        assert_eq!(gu.g2[1], 75.0);
        assert_eq!(gu.g2[2], 1.0);
        assert_eq!(gu.g2[3], 1.25);

        let macro_u = MacroScreenLook::default()
            .glitch(0.85)
            .ambient_tear(0.2)
            .pack(1920, 1080, 1.5, false, 90, ToneMapMode::Aces);
        assert!((macro_u.m0[1] - 0.85).abs() < 1e-6);
        assert_eq!(macro_u.m2[3], 2.0);
        assert_eq!(macro_u.m4, [1920.0, 1080.0, 90.0, 0.0]);

        let dither_u = DitherLook::default()
            .mode(DitherMode::Bayer8)
            .palette(DitherPalette::Blueprint)
            .pack(1920, 1080, 0.5, false, 30);
        assert_eq!(dither_u.d1[0], 2.0);
        assert_eq!(dither_u.d1[1], 4.0);

        let ascii_u = AsciiLook::default()
            .color_mode(AsciiColorMode::Source)
            .pack(1920, 1080, 0.5, false, 30);
        assert_eq!(ascii_u.a1[1], 2.0);

        let ht_u = HalftoneLook::default()
            .angle(45.0)
            .pack(1920, 1080, 0.5, false, 30);
        assert!((ht_u.h0[3] - std::f32::consts::FRAC_PI_4).abs() < 1e-6);

        let px_u = PixelLook::default()
            .palette(PixelPalette::AmberP3)
            .crt_enabled(true)
            .pack(1920, 1080, 0.5, false, 30);
        assert_eq!(px_u.p0, [1920.0, 1080.0, 480.0, 270.0]);
        assert_eq!(px_u.p1[0], 4.0);
        assert_eq!(px_u.p2[0], 1.0);

        let all_bytes: [&[u8]; 6] = [
            bytemuck::bytes_of(&gu),
            bytemuck::bytes_of(&macro_u),
            bytemuck::bytes_of(&dither_u),
            bytemuck::bytes_of(&ascii_u),
            bytemuck::bytes_of(&ht_u),
            bytemuck::bytes_of(&px_u),
        ];
        for bytes in all_bytes {
            assert_eq!(bytes.len() % 16, 0);
            for chunk in bytes.chunks_exact(4) {
                let v = f32::from_ne_bytes(chunk.try_into().unwrap());
                assert!(v.is_finite());
            }
        }
    }

    #[test]
    fn macro_pulse_glitch_curve() {
        let macro_look = MacroScreenLook::default();
        let action = macro_look.pulse_glitch(1.0, 0.1, 0.05, 0.25);
        macro_look.glitch.clear_timeline();
        let end = crate::reactive::compile_action(&action, 1.0);
        assert!((end - 1.4).abs() < 1e-6);

        assert!((macro_look.glitch.at(0.95)).abs() < 1e-4);
        assert!((macro_look.glitch.at(1.12) - 1.0).abs() < 1e-3);
        assert!((macro_look.glitch.at(1.42)).abs() < 1e-2);
    }
}
