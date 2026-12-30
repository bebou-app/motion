//! Analytical WebGPU raymarched 3D Liquid Glass, Frosted Crystal, & Machined Metal Slab block.

use std::any::Any;
use std::ops::Deref;
use std::sync::Arc;

use parking_lot::RwLock;

use crate::canvas::{Canvas2D, FontStyle, TextAlign, TextBaseline};
use crate::math::{Color, Ease, Mat4, Vec3, clamp, fnv1a64};
use crate::reactive::{Action, AnyProp, Prop, action_all, action_chain, action_wait};
use crate::stage::{Group3D, IntoNode, Node3D, NodeContent, SpecialGpuKind};
use crate::units::{Spring, Tween};

/// 96 floats = 384 bytes (4x mat4x4 + 8x vec4, strictly 16-byte aligned).
pub const LIQUID_GLASS_UNIFORM_FLOATS: usize = 96;
pub const LIQUID_GLASS_UNIFORM_BYTES: usize = LIQUID_GLASS_UNIFORM_FLOATS * 4;

/// Ink theme for etched front-face artwork.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum LiquidGlassTheme {
    Dark,
    Light,
}

/// Etched front-face layout mode.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum LiquidGlassLayout {
    Die,
    Card,
    Specimen,
    None,
}

/// Optical solver mode matching `liquid_glass_3d.wgsl` `optics3.x`.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum OpticsMode {
    Fast = 0,
    Raytrace = 1,
    Pathtrace = 2,
}

impl OpticsMode {
    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }
}

/// All 14 supported material presets (4 legacy + 10 curated glass/metal presets).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum LiquidGlassMaterial {
    LiquidGlass = 0,
    FrostedCrystal = 1,
    ObsidianGlass = 2,
    TitaniumGlass = 3,
    Clear = 4,
    Frosted = 5,
    Liquid = 6,
    Satin = 7,
    Smoked = 8,
    Amber = 9,
    Pearl = 10,
    Obsidian = 11,
    Chrome = 12,
    Aluminium = 13,
}

impl LiquidGlassMaterial {
    pub const ALL: [LiquidGlassMaterial; 14] = [
        Self::LiquidGlass,
        Self::FrostedCrystal,
        Self::ObsidianGlass,
        Self::TitaniumGlass,
        Self::Clear,
        Self::Frosted,
        Self::Liquid,
        Self::Satin,
        Self::Smoked,
        Self::Amber,
        Self::Pearl,
        Self::Obsidian,
        Self::Chrome,
        Self::Aluminium,
    ];

    #[inline]
    pub const fn index(self) -> usize {
        self as usize
    }

    pub fn from_index(index: usize) -> Self {
        Self::ALL[index.min(Self::ALL.len() - 1)]
    }

    pub const fn defaults(self) -> LiquidGlassMaterialDefaults {
        match self {
            // Legacy presets
            Self::LiquidGlass => LiquidGlassMaterialDefaults {
                frost: 0.22,
                tint_hex: "#EEF6FF",
                tint_strength: 0.22,
                saturation: 1.0,
                ior: 1.52,
                dispersion: 0.45,
                refraction_strength: 1.15,
                cushion: 0.25,
                theme: LiquidGlassTheme::Light,
            },
            Self::FrostedCrystal => LiquidGlassMaterialDefaults {
                frost: 0.22,
                tint_hex: "#FFFFFF",
                tint_strength: 0.32,
                saturation: 1.0,
                ior: 1.52,
                dispersion: 0.45,
                refraction_strength: 1.15,
                cushion: 0.25,
                theme: LiquidGlassTheme::Light,
            },
            Self::ObsidianGlass => LiquidGlassMaterialDefaults {
                frost: 0.22,
                tint_hex: "#18181F",
                tint_strength: 0.56,
                saturation: 1.0,
                ior: 1.52,
                dispersion: 0.45,
                refraction_strength: 1.15,
                cushion: 0.25,
                theme: LiquidGlassTheme::Light,
            },
            Self::TitaniumGlass => LiquidGlassMaterialDefaults {
                frost: 0.22,
                tint_hex: "#E5E7EB",
                tint_strength: 0.46,
                saturation: 1.0,
                ior: 1.52,
                dispersion: 0.45,
                refraction_strength: 1.15,
                cushion: 0.25,
                theme: LiquidGlassTheme::Dark,
            },
            // Curated glass & metal presets
            Self::Clear => LiquidGlassMaterialDefaults {
                frost: 0.05,
                tint_hex: "#FFFFFF",
                tint_strength: 0.04,
                saturation: 1.0,
                ior: 1.46,
                dispersion: 0.14,
                refraction_strength: 0.65,
                cushion: 0.52,
                theme: LiquidGlassTheme::Dark,
            },
            Self::Frosted => LiquidGlassMaterialDefaults {
                frost: 0.62,
                tint_hex: "#FFFFFF",
                tint_strength: 0.35,
                saturation: 1.4,
                ior: 1.48,
                dispersion: 0.12,
                refraction_strength: 0.55,
                cushion: 0.34,
                theme: LiquidGlassTheme::Dark,
            },
            Self::Liquid => LiquidGlassMaterialDefaults {
                frost: 0.09,
                tint_hex: "#FFFFFF",
                tint_strength: 0.06,
                saturation: 1.8,
                ior: 1.58,
                dispersion: 0.42,
                refraction_strength: 1.25,
                cushion: 0.78,
                theme: LiquidGlassTheme::Dark,
            },
            Self::Satin => LiquidGlassMaterialDefaults {
                frost: 0.96,
                tint_hex: "#FAF9F6",
                tint_strength: 0.55,
                saturation: 1.0,
                ior: 1.45,
                dispersion: 0.06,
                refraction_strength: 0.4,
                cushion: 0.34,
                theme: LiquidGlassTheme::Dark,
            },
            Self::Smoked => LiquidGlassMaterialDefaults {
                frost: 0.42,
                tint_hex: "#141413",
                tint_strength: 0.48,
                saturation: 1.2,
                ior: 1.5,
                dispersion: 0.12,
                refraction_strength: 0.6,
                cushion: 0.34,
                theme: LiquidGlassTheme::Light,
            },
            Self::Amber => LiquidGlassMaterialDefaults {
                frost: 0.46,
                tint_hex: "#E08A1E",
                tint_strength: 0.28,
                saturation: 1.4,
                ior: 1.5,
                dispersion: 0.18,
                refraction_strength: 0.68,
                cushion: 0.34,
                theme: LiquidGlassTheme::Dark,
            },
            Self::Pearl => LiquidGlassMaterialDefaults {
                frost: 0.72,
                tint_hex: "#ECEBF4",
                tint_strength: 0.44,
                saturation: 1.05,
                ior: 1.52,
                dispersion: 0.3,
                refraction_strength: 0.55,
                cushion: 0.34,
                theme: LiquidGlassTheme::Dark,
            },
            Self::Obsidian => LiquidGlassMaterialDefaults {
                frost: 0.46,
                tint_hex: "#0A0A0A",
                tint_strength: 0.68,
                saturation: 1.05,
                ior: 1.54,
                dispersion: 0.15,
                refraction_strength: 0.65,
                cushion: 0.34,
                theme: LiquidGlassTheme::Light,
            },
            Self::Chrome => LiquidGlassMaterialDefaults {
                frost: 0.0,
                tint_hex: "#E0E0EA",
                tint_strength: 1.0,
                saturation: 1.0,
                ior: 1.8,
                dispersion: 0.05,
                refraction_strength: 0.0,
                cushion: 0.25,
                theme: LiquidGlassTheme::Dark,
            },
            Self::Aluminium => LiquidGlassMaterialDefaults {
                frost: 0.0,
                tint_hex: "#CFCBC4",
                tint_strength: 1.0,
                saturation: 1.0,
                ior: 1.6,
                dispersion: 0.02,
                refraction_strength: 0.0,
                cushion: 0.25,
                theme: LiquidGlassTheme::Dark,
            },
        }
    }

    pub const fn default_optics_mode(self) -> OpticsMode {
        if self.index() >= 4 {
            OpticsMode::Raytrace
        } else {
            OpticsMode::Fast
        }
    }
}

/// Physical default optics for a [`LiquidGlassMaterial`].
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct LiquidGlassMaterialDefaults {
    pub frost: f64,
    pub tint_hex: &'static str,
    pub tint_strength: f64,
    pub saturation: f64,
    pub ior: f64,
    pub dispersion: f64,
    pub refraction_strength: f64,
    pub cushion: f64,
    pub theme: LiquidGlassTheme,
}

/// Etched artwork copy for a front or flipped face of a [`LiquidGlass3D`] slab.
#[derive(Clone, Debug, Default)]
pub struct LiquidGlassFaceContent {
    pub kicker: Option<String>,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub pills: Vec<String>,
    pub accent: Option<Color>,
    pub layout: Option<LiquidGlassLayout>,
    pub index_label: Option<String>,
    pub theme: Option<LiquidGlassTheme>,
}

impl LiquidGlassFaceContent {
    pub fn has_face_fields(&self) -> bool {
        self.title.is_some()
            || self.kicker.is_some()
            || self.subtitle.is_some()
            || !self.pills.is_empty()
            || self.layout.is_some()
            || self.index_label.is_some()
            || self.theme.is_some()
    }
}

/// Target pose, material, and etched face content for [`LiquidGlass3D::flip_to`].
#[derive(Clone, Debug, Default)]
pub struct LiquidGlassFlipTarget {
    pub kicker: Option<String>,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub pills: Option<Vec<String>>,
    pub accent: Option<Color>,
    pub layout: Option<LiquidGlassLayout>,
    pub index_label: Option<String>,
    pub theme: Option<LiquidGlassTheme>,
    pub material: Option<LiquidGlassMaterial>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub depth: Option<f64>,
    pub rot_y: Option<f64>,
    pub rot_x: Option<f64>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub z: Option<f64>,
    /// Number of full 360-degree spin turns around Y during the flip (default `1.0`).
    /// Pass `0.5` for a 180-degree half flip swapping at midpoint `0.5`.
    pub turns: Option<f64>,
}

/// Options for [`LiquidGlass3D::reveal`].
#[derive(Clone, Debug)]
pub struct LiquidGlassRevealOptions {
    pub duration: Option<f64>,
    pub from_z: f64,
    pub from_rot_y: f64,
    pub from_rot_x: f64,
    pub from_scale: f64,
    pub ease: Ease,
    pub delay: f64,
}

impl Default for LiquidGlassRevealOptions {
    fn default() -> Self {
        Self {
            duration: None,
            from_z: -120.0,
            from_rot_y: -22.0,
            from_rot_x: 10.0,
            from_scale: 0.84,
            ease: Ease::Spring(Spring::snappy()),
            delay: 0.0,
        }
    }
}

/// Construction options for [`LiquidGlass3D`].
#[derive(Clone, Debug)]
pub struct LiquidGlass3DOptions {
    pub material: LiquidGlassMaterial,
    pub width: f64,
    pub height: f64,
    pub depth: f64,
    pub corner_radius: f64,
    pub bevel: f64,
    pub ior: Option<f64>,
    pub dispersion: Option<f64>,
    pub frost: Option<f64>,
    pub refraction_strength: Option<f64>,
    pub saturation: Option<f64>,
    pub tint_strength: Option<f64>,
    pub tint: Option<Color>,
    pub accent: Color,
    pub layout: Option<LiquidGlassLayout>,
    pub index_label: Option<String>,
    pub kicker: Option<String>,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub pills: Vec<String>,
    pub back_face: Option<LiquidGlassFaceContent>,
    pub theme: Option<LiquidGlassTheme>,
    pub optics_mode: Option<OpticsMode>,
    pub path_samples: Option<u32>,
    pub ray_bounces: Option<u32>,
    pub refract_distance: f64,
    pub cushion: Option<f64>,
}

impl LiquidGlass3DOptions {
    /// Thin, flush Apple Liquid Glass panel preset calibrated for backing a `UiCard` or
    /// `HtmlSurface` without bulky double-borders or perspective parallax drift.
    ///
    /// Pairs naturally with [`LiquidGlass3D::front_face_z`] and [`LiquidGlass3D::wrap_front`].
    pub fn ui_panel(width: f64, height: f64, corner_radius: f64) -> Self {
        Self {
            material: LiquidGlassMaterial::Liquid,
            layout: Some(LiquidGlassLayout::None),
            optics_mode: Some(OpticsMode::Raytrace),
            ray_bounces: Some(2),
            width: width + 2.0,
            height: height + 2.0,
            depth: 16.0,
            corner_radius: corner_radius + 1.0,
            bevel: 5.0,
            ior: Some(1.48),
            dispersion: Some(0.24),
            frost: Some(0.22),
            refraction_strength: Some(0.82),
            saturation: Some(1.42),
            tint_strength: Some(0.44),
            tint: Some(Color::from_hex("#081228")),
            accent: Color::from_hex("#38BDF8"),
            cushion: Some(0.18),
            refract_distance: 320.0,
            ..Default::default()
        }
    }
}

impl Default for LiquidGlass3DOptions {
    fn default() -> Self {
        Self {
            material: LiquidGlassMaterial::LiquidGlass,
            width: 540.0,
            height: 540.0,
            depth: 88.0,
            corner_radius: 92.0,
            bevel: 24.0,
            ior: None,
            dispersion: None,
            frost: None,
            refraction_strength: None,
            saturation: None,
            tint_strength: None,
            tint: None,
            accent: Color::from_hex("#F97316"),
            layout: None,
            index_label: None,
            kicker: None,
            title: None,
            subtitle: None,
            pills: Vec::new(),
            back_face: None,
            theme: None,
            optics_mode: None,
            path_samples: None,
            ray_bounces: None,
            refract_distance: 240.0,
            cushion: None,
        }
    }
}

struct LiquidGlassState {
    material: LiquidGlassMaterial,
    corner_radius: f64,
    bevel: f64,
    refraction_strength: f64,
    saturation: f64,
    tint_strength: f64,
    tint: Color,
    accent: Color,
    layout: Option<LiquidGlassLayout>,
    index_label: Option<String>,
    kicker: Option<String>,
    title: Option<String>,
    subtitle: Option<String>,
    pills: Vec<String>,
    back_face: Option<LiquidGlassFaceContent>,
    extra_faces: Vec<LiquidGlassFaceContent>,
    theme: LiquidGlassTheme,
    optics_mode: OpticsMode,
    path_samples: u32,
    ray_bounces: u32,
    refract_distance: f64,
    cushion: f64,
    flip_count: usize,
    cumulative_flip_rot_y: f64,
}

impl LiquidGlassState {
    fn get_face_at(&self, face_idx: usize) -> Option<&LiquidGlassFaceContent> {
        if face_idx == 0 {
            None
        } else if face_idx == 1 {
            self.back_face.as_ref()
        } else {
            self.extra_faces
                .get(face_idx - 2)
                .or(self.back_face.as_ref())
        }
    }

    fn active_layout(&self, face_idx: usize) -> LiquidGlassLayout {
        if let Some(face) = self.get_face_at(face_idx)
            && let Some(l) = face.layout
        {
            return l;
        }
        self.layout.unwrap_or_else(|| {
            if !self.pills.is_empty() {
                LiquidGlassLayout::Card
            } else {
                LiquidGlassLayout::Die
            }
        })
    }

    fn active_theme(&self, face_idx: usize, active_mat: LiquidGlassMaterial) -> LiquidGlassTheme {
        if let Some(face) = self.get_face_at(face_idx)
            && let Some(th) = face.theme
        {
            return th;
        }
        if active_mat != self.material {
            return active_mat.defaults().theme;
        }
        self.theme
    }
}

/// Internal `NodeContent` implementation for [`LiquidGlass3D`].
pub struct LiquidGlassContent {
    state: RwLock<LiquidGlassState>,
    depth: Prop<f64>,
    ior: Prop<f64>,
    frost: Prop<f64>,
    dispersion: Prop<f64>,
    face_index: Prop<usize>,
    material_index: Prop<usize>,
}

impl LiquidGlassContent {
    fn eval_f64(prop: &Prop<f64>, t: f64, use_live: bool) -> f64 {
        if use_live { prop.value() } else { prop.at(t) }
    }

    fn eval_usize(prop: &Prop<usize>, t: f64, use_live: bool) -> usize {
        if use_live { prop.value() } else { prop.at(t) }
    }
}

impl NodeContent for LiquidGlassContent {
    fn kind_name(&self) -> &'static str {
        "liquidGlass3d"
    }

    fn special_gpu(&self) -> SpecialGpuKind {
        SpecialGpuKind::LiquidGlass
    }

    fn extra_props(&self) -> Vec<Arc<dyn AnyProp>> {
        vec![
            Arc::new(self.depth.clone()),
            Arc::new(self.ior.clone()),
            Arc::new(self.frost.clone()),
            Arc::new(self.dispersion.clone()),
            Arc::new(self.face_index.clone()),
            Arc::new(self.material_index.clone()),
        ]
    }

    fn liquid_glass_depth(&self, t: f64, use_live: bool) -> f32 {
        clamp(Self::eval_f64(&self.depth, t, use_live), 4.0, 400.0) as f32
    }

    fn dirty_hash(&self, node: &Node3D, t: f64, use_live: bool) -> Option<u64> {
        let w = Self::eval_f64(&node.width, t, use_live).round() as i64;
        let h = Self::eval_f64(&node.height, t, use_live).round() as i64;
        let f_idx = Self::eval_usize(&self.face_index, t, use_live);
        let m_idx = Self::eval_usize(&self.material_index, t, use_live);
        let active_mat = LiquidGlassMaterial::from_index(m_idx);
        let st = self.state.read();
        let face = st.get_face_at(f_idx);
        let layout = st.active_layout(f_idx);
        let theme = st.active_theme(f_idx, active_mat);
        let accent = face.and_then(|f| f.accent).unwrap_or(st.accent);
        let index_label = face
            .map(|f| f.index_label.as_deref().unwrap_or(""))
            .unwrap_or(st.index_label.as_deref().unwrap_or(""));
        let kicker = face
            .map(|f| f.kicker.as_deref().unwrap_or(""))
            .unwrap_or(st.kicker.as_deref().unwrap_or(""));
        let title = face
            .map(|f| f.title.as_deref().unwrap_or(""))
            .unwrap_or(st.title.as_deref().unwrap_or(""));
        let subtitle = face
            .map(|f| f.subtitle.as_deref().unwrap_or(""))
            .unwrap_or(st.subtitle.as_deref().unwrap_or(""));
        let pills = face.map(|f| f.pills.as_slice()).unwrap_or(st.pills.as_slice());

        let sig = format!(
            "lglass:{w}x{h}:{}:{}:{}:{f_idx}:{}:{}:{}:{index_label}:{kicker}:{title}:{subtitle}:{}",
            active_mat.index(),
            layout as u8,
            theme as u8,
            st.corner_radius.to_bits(),
            st.bevel.to_bits(),
            accent.to_hex(),
            pills.join("|"),
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, use_live: bool) {
        canvas.clear(Color::TRANSPARENT);
        let w = canvas.width();
        let h = canvas.height();
        let min_dim = w.min(h);

        let f_idx = Self::eval_usize(&self.face_index, t, use_live);
        let m_idx = Self::eval_usize(&self.material_index, t, use_live);
        let active_mat = LiquidGlassMaterial::from_index(m_idx);

        let st = self.state.read();
        let layout = st.active_layout(f_idx);
        if layout == LiquidGlassLayout::None {
            return;
        }
        let is_light_ink = st.active_theme(f_idx, active_mat) == LiquidGlassTheme::Light;
        let face = st.get_face_at(f_idx);
        let accent = face.and_then(|f| f.accent).unwrap_or(st.accent);
        let kicker = face
            .map(|f| f.kicker.as_deref())
            .unwrap_or(st.kicker.as_deref());
        let title = face
            .map(|f| f.title.as_deref())
            .unwrap_or(st.title.as_deref());
        let subtitle = face
            .map(|f| f.subtitle.as_deref())
            .unwrap_or(st.subtitle.as_deref());
        let pills: &[String] = face.map(|f| f.pills.as_slice()).unwrap_or(st.pills.as_slice());
        let index_label = face
            .map(|f| f.index_label.as_deref())
            .unwrap_or(st.index_label.as_deref());

        if layout == LiquidGlassLayout::Specimen {
            let pad_x = (w * 0.095).round();
            let baseline_y = h - (h * 0.085).round();
            let fs = (min_dim * 0.072).round().max(16.0);
            let right_label = index_label.or(kicker);
            let style = FontStyle::mono(fs, 600);
            let ink = if is_light_ink {
                Color::rgba(255, 255, 255, 0.88)
            } else {
                Color::rgba(26, 26, 25, 0.84)
            };
            if let Some(t_str) = title
                && !t_str.is_empty()
            {
                canvas.draw_text(
                    t_str,
                    pad_x,
                    baseline_y,
                    &style,
                    ink,
                    TextAlign::Left,
                    TextBaseline::Alphabetic,
                );
            }
            if let Some(r_str) = right_label
                && !r_str.is_empty()
            {
                canvas.draw_text(
                    r_str,
                    w - pad_x,
                    baseline_y,
                    &style,
                    ink,
                    TextAlign::Right,
                    TextBaseline::Alphabetic,
                );
            }
            return;
        }

        let eff_corner_r = (st.corner_radius as f32).min(min_dim * 0.17);
        let inset = ((st.bevel as f32) * 1.15).max(min_dim * 0.068).round();
        let inner_r = (eff_corner_r - inset * 0.55).max(12.0);

        // Crisp etched inner bevel frame hairline
        let frame_color = if is_light_ink {
            Color::rgba(255, 255, 255, 0.25)
        } else {
            Color::rgba(18, 18, 24, 0.22)
        };
        canvas.stroke_rounded_rect(
            inset,
            inset,
            (w - inset * 2.0).max(1.0),
            (h - inset * 2.0).max(1.0),
            inner_r,
            1.5,
            frame_color,
        );

        if layout == LiquidGlassLayout::Card {
            let pad = (inset + 34.0).max(min_dim * 0.14).round();
            let content_w = (w - pad * 2.0).max(1.0);
            let mut cursor_y = pad;

            if let Some(k) = kicker
                && !k.is_empty()
            {
                let k_size = 19.0_f32;
                let style = FontStyle::sans(k_size, 700).with_letter_spacing(k_size * 0.15);
                canvas.draw_text(
                    &k.to_uppercase(),
                    pad,
                    cursor_y,
                    &style,
                    accent,
                    TextAlign::Left,
                    TextBaseline::Top,
                );
                cursor_y += k_size + 18.0;
            }

            if let Some(t_str) = title
                && !t_str.is_empty()
            {
                let mut title_fs = (h * 0.21).round().min(84.0);
                let mut style = FontStyle::display(title_fs, 800).with_letter_spacing(-title_fs * 0.04);
                let (measured, _) = canvas.measure_text(t_str, &style);
                if measured > content_w && measured > 0.0 {
                    title_fs = (title_fs * (content_w / measured)).floor().max(28.0);
                    style = FontStyle::display(title_fs, 800).with_letter_spacing(-title_fs * 0.04);
                }
                let ink = if is_light_ink {
                    Color::rgba(255, 255, 255, 0.97)
                } else {
                    Color::rgba(15, 15, 20, 0.94)
                };
                canvas.draw_text(
                    t_str,
                    pad,
                    cursor_y,
                    &style,
                    ink,
                    TextAlign::Left,
                    TextBaseline::Top,
                );
                cursor_y += title_fs + 16.0;
            }

            if let Some(sub) = subtitle
                && !sub.is_empty()
            {
                let sub_fs = 26.0_f32;
                let style = FontStyle::sans(sub_fs, 500);
                let ink = if is_light_ink {
                    Color::rgba(244, 244, 245, 0.82)
                } else {
                    Color::rgba(24, 24, 30, 0.75)
                };
                canvas.draw_text(
                    sub,
                    pad,
                    cursor_y,
                    &style,
                    ink,
                    TextAlign::Left,
                    TextBaseline::Top,
                );
            }

            if !pills.is_empty() {
                let pill_fs = 18.0_f32;
                let pill_h = 42.0_f32;
                let pill_pad_x = 20.0_f32;
                let pill_gap = 12.0_f32;
                let pill_y = h - pad - pill_h;
                let mut px = pad;
                let style = FontStyle::sans(pill_fs, 600);
                let pill_fill = if is_light_ink {
                    Color::rgba(255, 255, 255, 0.12)
                } else {
                    Color::rgba(18, 18, 24, 0.08)
                };
                let pill_stroke = if is_light_ink {
                    Color::rgba(255, 255, 255, 0.26)
                } else {
                    Color::rgba(18, 18, 24, 0.16)
                };
                let pill_text = if is_light_ink {
                    Color::WHITE
                } else {
                    Color::from_hex("#18181B")
                };
                for label in pills {
                    let (text_w, _) = canvas.measure_text(label, &style);
                    let pill_w = text_w + pill_pad_x * 2.0;
                    if px + pill_w > w - pad + 4.0 {
                        break;
                    }
                    canvas.fill_rounded_rect(px, pill_y, pill_w, pill_h, pill_h * 0.5, pill_fill);
                    canvas.stroke_rounded_rect(
                        px,
                        pill_y,
                        pill_w,
                        pill_h,
                        pill_h * 0.5,
                        1.25,
                        pill_stroke,
                    );
                    canvas.draw_text(
                        label,
                        px + pill_w * 0.5,
                        pill_y + pill_h * 0.5 + 0.5,
                        &style,
                        pill_text,
                        TextAlign::Center,
                        TextBaseline::Middle,
                    );
                    px += pill_w + pill_gap;
                }
            }
            return;
        }

        // Default 'die' layout: registration dots + geometric GPU chip emblem + copy + glowing bottom bar
        let dot_offset = inset + (min_dim * 0.044).round();
        let dot_color = if is_light_ink {
            Color::rgba(255, 255, 255, 0.34)
        } else {
            Color::rgba(18, 18, 24, 0.30)
        };
        for (dx, dy) in [
            (dot_offset, dot_offset),
            (w - dot_offset, dot_offset),
            (dot_offset, h - dot_offset),
            (w - dot_offset, h - dot_offset),
        ] {
            canvas.fill_circle(dx, dy, 2.6, dot_color);
        }

        let has_copy = kicker.is_some_and(|s| !s.is_empty())
            || title.is_some_and(|s| !s.is_empty())
            || subtitle.is_some_and(|s| !s.is_empty());
        let emblem_size = min_dim * if has_copy { 0.145 } else { 0.22 };
        let emblem_cx = w * 0.5;
        let emblem_cy = if has_copy { h * 0.275 } else { h * 0.48 };

        // Soft luminous halo behind accent core
        let glow_r = emblem_size * 0.72;
        canvas.fill_radial_gradient_circle(
            emblem_cx,
            emblem_cy,
            glow_r,
            &[
                (0.0, accent.with_alpha(0.42)),
                (0.55, accent.with_alpha(0.14)),
                (1.0, accent.with_alpha(0.0)),
            ],
        );

        // Outer silicon die frame
        let outer_stroke = if is_light_ink {
            Color::rgba(255, 255, 255, 0.58)
        } else {
            Color::rgba(18, 18, 24, 0.52)
        };
        canvas.stroke_rounded_rect(
            emblem_cx - emblem_size * 0.5,
            emblem_cy - emblem_size * 0.5,
            emblem_size,
            emblem_size,
            emblem_size * 0.24,
            2.2,
            outer_stroke,
        );

        // Inner precision bezel around core
        let mid_size = emblem_size * 0.72;
        let mid_stroke = if is_light_ink {
            Color::rgba(255, 255, 255, 0.22)
        } else {
            Color::rgba(18, 18, 24, 0.20)
        };
        canvas.stroke_rounded_rect(
            emblem_cx - mid_size * 0.5,
            emblem_cy - mid_size * 0.5,
            mid_size,
            mid_size,
            mid_size * 0.22,
            1.25,
            mid_stroke,
        );

        // Micro die pins around emblem
        let pin_len = (emblem_size * 0.13).max(8.0);
        let pin_color = if is_light_ink {
            Color::rgba(255, 255, 255, 0.40)
        } else {
            Color::rgba(18, 18, 24, 0.36)
        };
        for i in -1..=1 {
            let offset = (i as f32) * emblem_size * 0.24;
            canvas.draw_line(
                emblem_cx + offset,
                emblem_cy - emblem_size * 0.5,
                emblem_cx + offset,
                emblem_cy - emblem_size * 0.5 - pin_len,
                1.8,
                pin_color,
            );
            canvas.draw_line(
                emblem_cx + offset,
                emblem_cy + emblem_size * 0.5,
                emblem_cx + offset,
                emblem_cy + emblem_size * 0.5 + pin_len,
                1.8,
                pin_color,
            );
            canvas.draw_line(
                emblem_cx - emblem_size * 0.5,
                emblem_cy + offset,
                emblem_cx - emblem_size * 0.5 - pin_len,
                emblem_cy + offset,
                1.8,
                pin_color,
            );
            canvas.draw_line(
                emblem_cx + emblem_size * 0.5,
                emblem_cy + offset,
                emblem_cx + emblem_size * 0.5 + pin_len,
                emblem_cy + offset,
                1.8,
                pin_color,
            );
        }

        // Luminous accent die core + specular glint
        let core_size = emblem_size * 0.44;
        canvas.fill_rounded_rect(
            emblem_cx - core_size * 0.5,
            emblem_cy - core_size * 0.5,
            core_size,
            core_size,
            core_size * 0.25,
            accent,
        );
        canvas.fill_circle(
            emblem_cx - core_size * 0.16,
            emblem_cy - core_size * 0.16,
            core_size * 0.11,
            Color::rgba(255, 255, 255, 0.65),
        );

        if let Some(k) = kicker
            && !k.is_empty()
        {
            let k_size = (min_dim * 0.034).round().max(14.0);
            let style = FontStyle::sans(k_size, 700).with_letter_spacing(k_size * 0.2);
            canvas.draw_text(
                &k.to_uppercase(),
                w * 0.5,
                h * 0.435,
                &style,
                accent,
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }

        if let Some(t_str) = title
            && !t_str.is_empty()
        {
            let mut title_fs = (w * 0.168).round().min(88.0);
            let max_title_w = w * 0.78;
            let mut style = FontStyle::display(title_fs, 800).with_letter_spacing(-title_fs * 0.04);
            let (measured, _) = canvas.measure_text(t_str, &style);
            if measured > max_title_w && measured > 0.0 {
                title_fs = (title_fs * (max_title_w / measured)).floor().max(28.0);
                style = FontStyle::display(title_fs, 800).with_letter_spacing(-title_fs * 0.04);
            }
            let ink = if is_light_ink {
                Color::rgba(255, 255, 255, 0.96)
            } else {
                Color::rgba(15, 15, 20, 0.94)
            };
            canvas.draw_text(
                t_str,
                w * 0.5,
                h * 0.57,
                &style,
                ink,
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }

        if let Some(sub) = subtitle
            && !sub.is_empty()
        {
            let sub_fs = (min_dim * 0.042).round().max(16.0);
            let style = FontStyle::sans(sub_fs, 600).with_letter_spacing(0.2);
            let ink = if is_light_ink {
                Color::rgba(255, 255, 255, 0.74)
            } else {
                Color::rgba(24, 24, 30, 0.74)
            };
            canvas.draw_text(
                sub,
                w * 0.5,
                h * 0.715,
                &style,
                ink,
                TextAlign::Center,
                TextBaseline::Middle,
            );
        }

        // Glowing bottom accent bar
        let strip_w = w * 0.30;
        let strip_h = 4.5_f32;
        let strip_x = (w - strip_w) * 0.5;
        let strip_y = h - inset - (min_dim * 0.052).round();
        canvas.fill_linear_gradient_rect(
            strip_x - 10.0,
            strip_y - 4.0,
            strip_w + 20.0,
            strip_h + 8.0,
            6.0,
            strip_x,
            strip_y,
            strip_x + strip_w,
            strip_y,
            &[
                (0.0, accent.with_alpha(0.0)),
                (0.2, accent.with_alpha(0.35)),
                (0.5, accent.with_alpha(0.50)),
                (0.8, accent.with_alpha(0.35)),
                (1.0, accent.with_alpha(0.0)),
            ],
        );
        canvas.fill_rounded_rect(strip_x, strip_y, strip_w, strip_h, strip_h * 0.5, accent);
    }

    fn pack_liquid_glass(
        &self,
        node: &Node3D,
        inv_vp: &Mat4,
        vp: &Mat4,
        inv_model: &Mat4,
        model: &Mat4,
        cam_pos: Vec3,
        aspect: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> Option<[f32; LIQUID_GLASS_UNIFORM_FLOATS]> {
        let w = Self::eval_f64(&node.width, t, use_live).max(2.0);
        let h = Self::eval_f64(&node.height, t, use_live).max(2.0);
        let half_w = w * 0.5;
        let half_h = h * 0.5;
        let depth_val = clamp(Self::eval_f64(&self.depth, t, use_live), 4.0, 400.0);
        let half_d = depth_val * 0.5;

        let st = self.state.read();
        let bevel = clamp(
            st.bevel,
            1.0,
            (half_w * 0.45).min(half_h * 0.45).min(half_d * 0.92),
        );
        let eff_corner_r = st.corner_radius.min(w.min(h) * 0.17);
        let corner_radius = clamp(
            eff_corner_r,
            bevel + 1.0,
            (half_w.min(half_h) - 1.0).max(bevel + 1.0),
        );

        let base_mat_idx = st.material.index();
        let base_defaults = st.material.defaults();
        let mat_idx = Self::eval_usize(&self.material_index, t, use_live)
            .min(LiquidGlassMaterial::ALL.len() - 1);
        let swapped = mat_idx != base_mat_idx;
        let active_mat = LiquidGlassMaterial::from_index(mat_idx);
        let active_defaults = active_mat.defaults();

        let raw_ior = Self::eval_f64(&self.ior, t, use_live);
        let raw_dispersion = Self::eval_f64(&self.dispersion, t, use_live);
        let raw_frost = Self::eval_f64(&self.frost, t, use_live);
        let ior = clamp(
            if swapped && (raw_ior - self.ior.initial()).abs() < 1e-6 {
                active_defaults.ior
            } else {
                raw_ior
            },
            1.05,
            2.2,
        );
        let dispersion = clamp(
            if swapped && (raw_dispersion - self.dispersion.initial()).abs() < 1e-6 {
                active_defaults.dispersion
            } else {
                raw_dispersion
            },
            0.0,
            1.0,
        );
        let frost = clamp(
            if swapped && (raw_frost - self.frost.initial()).abs() < 1e-6 {
                active_defaults.frost
            } else {
                raw_frost
            },
            0.0,
            1.0,
        );
        let refraction_strength = clamp(
            if swapped {
                active_defaults.refraction_strength
            } else {
                st.refraction_strength
            },
            0.0,
            2.0,
        );
        let saturation = clamp(
            if swapped {
                active_defaults.saturation
            } else {
                st.saturation
            },
            0.2,
            2.5,
        );
        let tint_strength = clamp(
            if swapped {
                active_defaults.tint_strength
            } else {
                st.tint_strength
            },
            0.0,
            1.0,
        );
        let active_tint = if swapped {
            Color::from_hex(active_defaults.tint_hex)
        } else {
            st.tint
        };

        let f_idx = Self::eval_usize(&self.face_index, t, use_live);
        let active_layout = st.active_layout(f_idx);
        let specimen_mode = if matches!(
            active_layout,
            LiquidGlassLayout::Specimen | LiquidGlassLayout::None
        ) {
            1.0_f32
        } else {
            0.0_f32
        };

        let cushion = clamp(
            if swapped && (st.cushion - base_defaults.cushion).abs() < 1e-6 {
                active_defaults.cushion
            } else {
                st.cushion
            },
            0.0,
            1.0,
        );

        let base_default_optics = st.material.default_optics_mode();
        let active_optics_mode = if swapped && st.optics_mode == base_default_optics {
            active_mat.default_optics_mode()
        } else {
            st.optics_mode
        };
        let optics_mode_idx = active_optics_mode.index() as f32;
        let path_samples = st.path_samples.clamp(1, 12) as f32;
        let ray_bounces = st.ray_bounces.clamp(1, 4) as f32;
        let refract_distance = clamp(st.refract_distance, 20.0, 1200.0) as f32;

        let opacity = clamp(Self::eval_f64(&node.opacity, t, use_live), 0.0, 1.0) as f32;
        let emissive = Self::eval_f64(&node.emissive, t, use_live).max(0.0);
        let bloom = Self::eval_f64(&node.bloom_boost, t, use_live).max(0.0);
        let emissive_gain = (1.0 + emissive + bloom * 0.85).max(0.1) as f32;

        let tint_lin = active_tint.to_linear_rgb();
        let accent_lin = st.accent.to_linear_rgb();

        let mut out = [0.0_f32; LIQUID_GLASS_UNIFORM_FLOATS];
        out[0..16].copy_from_slice(&inv_vp.0);
        out[16..32].copy_from_slice(&inv_model.0);
        out[32..48].copy_from_slice(&model.0);

        // camPosTime
        out[48] = if cam_pos.x.is_finite() { cam_pos.x } else { 0.0 };
        out[49] = if cam_pos.y.is_finite() { cam_pos.y } else { 0.0 };
        out[50] = if cam_pos.z.is_finite() { cam_pos.z } else { 1000.0 };
        out[51] = if t.is_finite() { t as f32 } else { 0.0 };

        // boxDims
        out[52] = half_w as f32;
        out[53] = half_h as f32;
        out[54] = half_d as f32;
        out[55] = corner_radius as f32;

        // optics0
        out[56] = bevel as f32;
        out[57] = ior as f32;
        out[58] = dispersion as f32;
        out[59] = frost as f32;

        // optics1
        out[60] = refraction_strength as f32;
        out[61] = opacity;
        out[62] = emissive_gain;
        out[63] = mat_idx as f32;

        // tintRgba
        out[64] = tint_lin[0];
        out[65] = tint_lin[1];
        out[66] = tint_lin[2];
        out[67] = frame_idx as f32;

        // accentRgba
        out[68] = accent_lin[0];
        out[69] = accent_lin[1];
        out[70] = accent_lin[2];
        out[71] = if aspect.is_finite() { aspect.max(0.1) } else { 16.0 / 9.0 };

        // optics2
        out[72] = saturation as f32;
        out[73] = tint_strength as f32;
        out[74] = specimen_mode;
        out[75] = cushion as f32;

        // optics3
        out[76] = optics_mode_idx;
        out[77] = path_samples;
        out[78] = ray_bounces;
        out[79] = refract_distance;

        // VP
        out[80..96].copy_from_slice(&vp.0);

        Some(out)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// Raymarched 3D Liquid Glass, Frosted Crystal, & Machined Metal Slab block handle.
#[derive(Clone)]
pub struct LiquidGlass3D {
    node: Node3D,
    content: Arc<LiquidGlassContent>,
    pub depth: Prop<f64>,
    pub ior: Prop<f64>,
    pub frost: Prop<f64>,
    pub dispersion: Prop<f64>,
    pub face_index: Prop<usize>,
    pub material_index: Prop<usize>,
}

impl Deref for LiquidGlass3D {
    type Target = Node3D;
    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.node
    }
}

impl IntoNode for LiquidGlass3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node
    }
}

impl IntoNode for &LiquidGlass3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.node.clone()
    }
}

impl LiquidGlass3D {
    pub fn new(opts: LiquidGlass3DOptions) -> Self {
        let material = opts.material;
        let defaults = material.defaults();
        let optics_mode = opts.optics_mode.unwrap_or_else(|| material.default_optics_mode());
        let path_samples = opts
            .path_samples
            .unwrap_or(if optics_mode == OpticsMode::Pathtrace { 6 } else { 1 })
            .clamp(1, 12);
        let ray_bounces = opts
            .ray_bounces
            .unwrap_or(if optics_mode == OpticsMode::Pathtrace { 3 } else { 2 })
            .clamp(1, 4);

        let depth = Prop::new(clamp(opts.depth, 4.0, 400.0));
        let ior = Prop::new(clamp(opts.ior.unwrap_or(defaults.ior), 1.05, 2.2));
        let frost = Prop::new(clamp(opts.frost.unwrap_or(defaults.frost), 0.0, 1.0));
        let dispersion = Prop::new(clamp(opts.dispersion.unwrap_or(defaults.dispersion), 0.0, 1.0));
        let face_index = Prop::new(0usize);
        let material_index = Prop::new(material.index());

        let state = LiquidGlassState {
            material,
            corner_radius: opts.corner_radius.max(0.0),
            bevel: opts.bevel.max(1.0),
            refraction_strength: clamp(
                opts.refraction_strength.unwrap_or(defaults.refraction_strength),
                0.0,
                2.0,
            ),
            saturation: clamp(opts.saturation.unwrap_or(defaults.saturation), 0.2, 2.5),
            tint_strength: clamp(opts.tint_strength.unwrap_or(defaults.tint_strength), 0.0, 1.0),
            tint: opts.tint.unwrap_or_else(|| Color::from_hex(defaults.tint_hex)),
            accent: opts.accent,
            layout: opts.layout,
            index_label: opts.index_label,
            kicker: opts.kicker,
            title: opts.title,
            subtitle: opts.subtitle,
            pills: opts.pills,
            back_face: opts.back_face,
            extra_faces: Vec::new(),
            theme: opts.theme.unwrap_or(defaults.theme),
            optics_mode,
            path_samples,
            ray_bounces,
            refract_distance: clamp(opts.refract_distance, 20.0, 1200.0),
            cushion: clamp(opts.cushion.unwrap_or(defaults.cushion), 0.0, 1.0),
            flip_count: 0,
            cumulative_flip_rot_y: 0.0,
        };

        let content = Arc::new(LiquidGlassContent {
            state: RwLock::new(state),
            depth: depth.clone(),
            ior: ior.clone(),
            frost: frost.clone(),
            dispersion: dispersion.clone(),
            face_index: face_index.clone(),
            material_index: material_index.clone(),
        });

        // Share the exact same `Arc<LiquidGlassContent>` between `Node3D` and handle.
        let node = Node3D::new(SharedContent(Arc::clone(&content)))
            .size(opts.width, opts.height)
            .cast_shadow(true)
            .dpr(2.0);

        Self {
            node,
            content,
            depth,
            ior,
            frost,
            dispersion,
            face_index,
            material_index,
        }
    }

    pub fn material(material: LiquidGlassMaterial) -> Self {
        Self::new(LiquidGlass3DOptions {
            material,
            ..Default::default()
        })
    }

    /// Creates a thin, flush optical glass backing panel for a `UiCard` of logical size
    /// `(width, height)` and `corner_radius`, avoiding chunky specimen-slab bevels.
    pub fn ui_panel(width: f64, height: f64, corner_radius: f64) -> Self {
        Self::new(LiquidGlass3DOptions::ui_panel(width, height, corner_radius))
            .cast_shadow(false)
            .render_order(5)
    }

    /// Exact local `z` offset (`depth * 0.5 + 1.0`) for mounting a `UiCard` flush on the
    /// front face of this glass slab without perspective edge drift.
    pub fn front_face_z(&self) -> f64 {
        self.depth.initial() * 0.5 + 1.0
    }

    /// Groups this glass slab with a front-mounted node (typically a `UiCard`) positioned
    /// flush at [`Self::front_face_z`] and ordered strictly above the glass pass.
    pub fn wrap_front(&self, front: impl IntoNode) -> Group3D {
        let group = Group3D::group();
        let slab_order = self.node.render_order_value();
        let mut front_node = front.into_node();
        front_node.z.set_initial(self.front_face_z());
        if front_node.render_order_value() <= slab_order {
            front_node = front_node.render_order(slab_order + 10);
        }
        group.add(&self.node);
        group.add(&front_node);
        group
    }

    /// Returns the active material preset at time `t` (tracking `flip_to` swaps).
    pub fn active_material(&self, t: f64, use_live: bool) -> LiquidGlassMaterial {
        let idx = LiquidGlassContent::eval_usize(&self.material_index, t, use_live);
        LiquidGlassMaterial::from_index(idx)
    }

    /// Returns the active front-face layout at time `t`.
    pub fn active_layout(&self, t: f64, use_live: bool) -> LiquidGlassLayout {
        let f_idx = LiquidGlassContent::eval_usize(&self.face_index, t, use_live);
        self.content.state.read().active_layout(f_idx)
    }

    /// Returns the active etched ink theme at time `t`.
    pub fn active_theme(&self, t: f64, use_live: bool) -> LiquidGlassTheme {
        let f_idx = LiquidGlassContent::eval_usize(&self.face_index, t, use_live);
        let active_mat = self.active_material(t, use_live);
        self.content.state.read().active_theme(f_idx, active_mat)
    }

    /// Physically reshapes and spins this slab into a new silhouette, material preset, and face.
    /// Face content and material swap invisibly at the edge-on spin midpoint (0.5 for 180°, 0.36 for 360°+).
    pub fn flip_to(&self, target: LiquidGlassFlipTarget, tween: impl Into<Tween>) -> Action {
        let tw = tween.into();
        let duration = tw.duration.unwrap_or(1.1).max(0.25);
        let ease = tw.ease;
        let delay = tw.delay;

        let mut st = self.content.state.write();
        let has_face_fields = target.title.is_some()
            || target.kicker.is_some()
            || target.subtitle.is_some()
            || target.pills.is_some()
            || target.layout.is_some()
            || target.index_label.is_some()
            || target.theme.is_some();

        let mut target_face_idx = 1usize;
        if has_face_fields {
            let default_flip_layout = match st.layout {
                Some(LiquidGlassLayout::Specimen) => LiquidGlassLayout::Specimen,
                Some(LiquidGlassLayout::None) => LiquidGlassLayout::None,
                _ => LiquidGlassLayout::Card,
            };
            let face_content = LiquidGlassFaceContent {
                kicker: target.kicker,
                title: target.title,
                subtitle: target.subtitle,
                pills: target.pills.unwrap_or_default(),
                accent: Some(target.accent.unwrap_or(st.accent)),
                layout: Some(target.layout.unwrap_or(default_flip_layout)),
                index_label: target.index_label,
                theme: target.theme.or_else(|| target.material.map(|m| m.defaults().theme)),
            };
            if st.flip_count == 0 {
                st.back_face = Some(face_content);
                target_face_idx = 1;
            } else {
                st.extra_faces.push(face_content);
                target_face_idx = 1 + st.extra_faces.len();
            }
        }
        let has_back_face = st.back_face.is_some();

        let turns = target.turns.unwrap_or(1.0);
        let base_rot_y = target.rot_y.unwrap_or(st.cumulative_flip_rot_y);
        let end_rot_y = base_rot_y + turns * 360.0;
        st.cumulative_flip_rot_y = end_rot_y;
        st.flip_count += 1;
        drop(st);

        let swap_at = duration * if turns.abs() <= 0.6 { 0.5 } else { 0.36 };
        let spin_tw = Tween::dur(duration).ease(ease).delay(delay);

        let mut swap_actions = Vec::new();
        if has_face_fields || has_back_face {
            swap_actions.push(self.face_index.snap(target_face_idx));
        }
        if let Some(next_mat) = target.material {
            let next_defaults = next_mat.defaults();
            swap_actions.push(self.material_index.snap(next_mat.index()));
            swap_actions.push(self.frost.snap(next_defaults.frost));
            swap_actions.push(self.ior.snap(next_defaults.ior));
            swap_actions.push(self.dispersion.snap(next_defaults.dispersion));
        }

        let mut actions = vec![
            self.node.rot_y.to(end_rot_y, spin_tw),
            self.node.rot_x.to(target.rot_x.unwrap_or(0.0), spin_tw),
        ];
        if !swap_actions.is_empty() {
            let mut chain = Vec::new();
            if delay > 0.0 {
                chain.push(action_wait(delay));
            }
            chain.push(action_wait(swap_at));
            if swap_actions.len() == 1 {
                chain.push(swap_actions.remove(0));
            } else {
                chain.push(action_all(swap_actions));
            }
            actions.push(action_chain(chain));
        }
        if let Some(w) = target.width {
            actions.push(self.node.width.to(w, spin_tw));
        }
        if let Some(h) = target.height {
            actions.push(self.node.height.to(h, spin_tw));
        }
        if let Some(d) = target.depth {
            actions.push(self.depth.to(d, spin_tw));
        }
        if let Some(x) = target.x {
            actions.push(self.node.x.to(x, spin_tw));
        }
        if let Some(y) = target.y {
            actions.push(self.node.y.to(y, spin_tw));
        }
        if let Some(z) = target.z {
            actions.push(self.node.z.to(z, spin_tw));
        }

        action_all(actions)
    }

    /// Crisp 3D spring reveal into the slab's initial pose.
    pub fn reveal(&self, opts: LiquidGlassRevealOptions) -> Action {
        let mut tw = Tween::from(opts.ease).delay(opts.delay);
        if let Some(dur) = opts.duration {
            tw = tw.duration(dur);
        }
        let fade_dur = opts
            .duration
            .map_or(0.24, |d| (d * 0.52).min(0.28));
        let fade_tw = Tween::dur(fade_dur).out_cubic().delay(opts.delay);
        let vis_action = if opts.delay > 0.0 {
            action_chain(vec![action_wait(opts.delay), self.node.visible.snap(true)])
        } else {
            self.node.visible.snap(true)
        };
        action_all(vec![
            vis_action,
            self.node.opacity.from_to(0.0, 1.0, fade_tw),
            self.node.scale.from_to(opts.from_scale, 1.0, tw),
            self.node
                .rot_y
                .from_to(opts.from_rot_y, self.node.rot_y.initial(), tw),
            self.node
                .rot_x
                .from_to(opts.from_rot_x, self.node.rot_x.initial(), tw),
            self.node.z.from_to(opts.from_z, self.node.z.initial(), tw),
        ])
    }

    /// Convenience helper calling [`Self::pack_liquid_glass`] via the node's content.
    #[allow(clippy::too_many_arguments)]
    pub fn pack_uniforms(
        &self,
        inv_vp: &Mat4,
        vp: &Mat4,
        inv_model: &Mat4,
        model: &Mat4,
        cam_pos: Vec3,
        aspect: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> [f32; LIQUID_GLASS_UNIFORM_FLOATS] {
        self.content
            .pack_liquid_glass(
                &self.node, inv_vp, vp, inv_model, model, cam_pos, aspect, t, frame_idx, use_live,
            )
            .expect("LiquidGlassContent always returns 96-float uniform array")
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

    pub fn depth_val(self, depth: f64) -> Self {
        self.depth.set_initial(clamp(depth, 4.0, 400.0));
        self
    }

    pub fn corner_radius(self, r: f64) -> Self {
        self.content.state.write().corner_radius = r.max(0.0);
        self
    }

    pub fn bevel(self, b: f64) -> Self {
        self.content.state.write().bevel = b.max(1.0);
        self
    }

    pub fn accent(self, color: impl Into<Color>) -> Self {
        self.content.state.write().accent = color.into();
        self
    }

    pub fn layout(self, layout: LiquidGlassLayout) -> Self {
        self.content.state.write().layout = Some(layout);
        self
    }

    pub fn index_label(self, label: impl Into<String>) -> Self {
        self.content.state.write().index_label = Some(label.into());
        self
    }

    pub fn kicker(self, kicker: impl Into<String>) -> Self {
        self.content.state.write().kicker = Some(kicker.into());
        self
    }

    pub fn title(self, title: impl Into<String>) -> Self {
        self.content.state.write().title = Some(title.into());
        self
    }

    pub fn subtitle(self, subtitle: impl Into<String>) -> Self {
        self.content.state.write().subtitle = Some(subtitle.into());
        self
    }

    pub fn pills(self, pills: impl IntoIterator<Item = impl Into<String>>) -> Self {
        self.content.state.write().pills = pills.into_iter().map(Into::into).collect();
        self
    }

    pub fn theme(self, theme: LiquidGlassTheme) -> Self {
        self.content.state.write().theme = theme;
        self
    }

    pub fn optics_mode(self, mode: OpticsMode) -> Self {
        {
            let mut st = self.content.state.write();
            st.optics_mode = mode;
            if mode == OpticsMode::Pathtrace && st.path_samples == 1 {
                st.path_samples = 6;
                st.ray_bounces = st.ray_bounces.max(3);
            }
        }
        self
    }

    pub fn path_samples(self, samples: u32) -> Self {
        self.content.state.write().path_samples = samples.clamp(1, 12);
        self
    }

    pub fn ray_bounces(self, bounces: u32) -> Self {
        self.content.state.write().ray_bounces = bounces.clamp(1, 4);
        self
    }

    pub fn refract_distance(self, dist: f64) -> Self {
        self.content.state.write().refract_distance = clamp(dist, 20.0, 1200.0);
        self
    }

    pub fn cushion(self, cushion: f64) -> Self {
        self.content.state.write().cushion = clamp(cushion, 0.0, 1.0);
        self
    }
}

struct SharedContent(Arc<LiquidGlassContent>);

impl NodeContent for SharedContent {
    fn kind_name(&self) -> &'static str {
        self.0.kind_name()
    }
    fn special_gpu(&self) -> SpecialGpuKind {
        self.0.special_gpu()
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
    fn pack_liquid_glass(
        &self,
        node: &Node3D,
        inv_vp: &Mat4,
        vp: &Mat4,
        inv_model: &Mat4,
        model: &Mat4,
        cam_pos: Vec3,
        aspect: f32,
        t: f64,
        frame_idx: u32,
        use_live: bool,
    ) -> Option<[f32; 96]> {
        self.0.pack_liquid_glass(
            node, inv_vp, vp, inv_model, model, cam_pos, aspect, t, frame_idx, use_live,
        )
    }
    fn liquid_glass_depth(&self, t: f64, use_live: bool) -> f32 {
        self.0.liquid_glass_depth(t, use_live)
    }
    fn as_any(&self) -> &dyn Any {
        self.0.as_any()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::units::DurationExt;

    #[test]
    fn all_14_materials_and_uniform_layout() {
        assert_eq!(LiquidGlassMaterial::ALL.len(), 14);
        assert_eq!(LIQUID_GLASS_UNIFORM_FLOATS, 96);
        assert_eq!(LIQUID_GLASS_UNIFORM_BYTES, 384);

        // Curated materials default to Raytrace; legacy default to Fast
        assert_eq!(
            LiquidGlassMaterial::LiquidGlass.default_optics_mode(),
            OpticsMode::Fast
        );
        assert_eq!(
            LiquidGlassMaterial::TitaniumGlass.default_optics_mode(),
            OpticsMode::Fast
        );
        assert_eq!(
            LiquidGlassMaterial::Clear.default_optics_mode(),
            OpticsMode::Raytrace
        );
        assert_eq!(
            LiquidGlassMaterial::Aluminium.default_optics_mode(),
            OpticsMode::Raytrace
        );

        let glass = LiquidGlass3D::material(LiquidGlassMaterial::Liquid)
            .size(600.0, 400.0)
            .depth_val(90.0)
            .corner_radius(60.0)
            .bevel(20.0)
            .accent(Color::from_hex("#F97316"))
            .kicker("GPU")
            .title("LIQUID")
            .id("lg-hero");
        assert_eq!(glass.node_id(), "lg-hero");
        assert_eq!(glass.active_material(0.0, false), LiquidGlassMaterial::Liquid);
        assert_eq!(glass.active_layout(0.0, false), LiquidGlassLayout::Die);

        let id = Mat4::identity();
        let buf = glass.pack_uniforms(
            &id,
            &id,
            &id,
            &id,
            Vec3::new(0.0, 0.0, 1200.0),
            16.0 / 9.0,
            1.5,
            42,
            false,
        );
        assert_eq!(buf.len(), 96);
        assert!((buf[48] - 0.0).abs() < 1e-5);
        assert!((buf[50] - 1200.0).abs() < 1e-5);
        assert!((buf[51] - 1.5).abs() < 1e-5);
        assert!((buf[52] - 300.0).abs() < 1e-5);
        assert!((buf[53] - 200.0).abs() < 1e-5);
        assert!((buf[54] - 45.0).abs() < 1e-5);
        assert!((buf[56] - 20.0).abs() < 1e-5);
        assert!((buf[57] - 1.58).abs() < 1e-4); // Liquid IOR
        assert!((buf[63] - 6.0).abs() < 1e-5); // Liquid index
        assert!((buf[67] - 42.0).abs() < 1e-5); // frameIndex
        assert!((buf[72] - 1.8).abs() < 1e-4); // Liquid saturation
        assert!((buf[75] - 0.78).abs() < 1e-4); // Liquid cushion
        assert!((buf[76] - 1.0).abs() < 1e-5); // Raytrace mode
    }

    #[test]
    fn flip_to_180_and_360_swaps_face_and_material_at_midpoint() {
        let slab = LiquidGlass3D::material(LiquidGlassMaterial::Clear)
            .size(400.0, 400.0)
            .title("FRONT");

        let mut stage = crate::stage::Stage::new();
        stage.add(slab.clone());
        stage.act(|a| {
            a.run(slab.flip_to(
                LiquidGlassFlipTarget {
                    title: Some("BACK".into()),
                    material: Some(LiquidGlassMaterial::Chrome),
                    turns: Some(0.5),
                    ..Default::default()
                },
                1.0.s().in_out_cubic(),
            ));
        });

        stage.seek(0.25);
        assert_eq!(slab.face_index.value(), 0);
        assert_eq!(slab.active_material(0.25, true), LiquidGlassMaterial::Clear);

        stage.seek(0.6);
        assert_eq!(slab.face_index.value(), 1);
        assert_eq!(slab.active_material(0.6, true), LiquidGlassMaterial::Chrome);

        // Ensure etched canvas renders cleanly for all 4 layouts
        for layout in [
            LiquidGlassLayout::Die,
            LiquidGlassLayout::Card,
            LiquidGlassLayout::Specimen,
            LiquidGlassLayout::None,
        ] {
            let l = LiquidGlass3D::material(LiquidGlassMaterial::Frosted)
                .size(200.0, 200.0)
                .layout(layout)
                .kicker("MAT")
                .title("TEST")
                .subtitle("sub")
                .pills(["A", "B"])
                .index_label("01");
            let mut canvas = Canvas2D::new(200.0, 200.0, 1.0);
            l.content().render_surface(&l, &mut canvas, 0.0, false);
        }
    }

    #[test]
    fn ui_panel_preset_and_wrap_front() {
        let opts = LiquidGlass3DOptions::ui_panel(720.0, 420.0, 22.0);
        assert_eq!(opts.width, 722.0);
        assert_eq!(opts.height, 422.0);
        assert_eq!(opts.depth, 16.0);
        assert_eq!(opts.bevel, 5.0);
        assert_eq!(opts.corner_radius, 23.0);
        assert_eq!(opts.cushion, Some(0.18));

        let panel = LiquidGlass3D::ui_panel(720.0, 420.0, 22.0);
        assert!((panel.front_face_z() - 9.0).abs() < 1e-6);

        let ui_node = crate::nodes::UiCard::new(crate::ui::box_().full_size()).size(720.0, 420.0);
        let group = panel.wrap_front(ui_node.clone());
        assert_eq!(group.children().len(), 2);
        assert!((ui_node.z.initial() - 9.0).abs() < 1e-6);
        assert!(ui_node.render_order_value() > panel.render_order_value());
    }
}
