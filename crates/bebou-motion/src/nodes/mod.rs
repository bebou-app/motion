//! Built-in 3D node handles (`Window3D`, `CodeStream`, `Terminal3D`, `Cursor3D`, `VideoPlate`,
//! `UiCard`/`UiSurface`, `AudioOrb3D`, and `AmbientVfx`).
//!
//! Each node handle wraps a [`crate::stage::Node3D`] plus any node-specific reactive [`Prop`]s,
//! implements `Deref<Target = Node3D>` and [`crate::stage::IntoNode`], and exposes chainable
//! builder methods matching the `Stage` DSL.

pub(crate) fn fnv1a64_init() -> u64 {
    0xcbf2_9ce4_8422_2325
}

#[inline]
pub(crate) fn fnv1a64_bytes(mut h: u64, bytes: &[u8]) -> u64 {
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

#[inline]
pub(crate) fn hash_u64(h: u64, v: u64) -> u64 {
    fnv1a64_bytes(h, &v.to_le_bytes())
}

#[inline]
pub(crate) fn hash_i64(h: u64, v: i64) -> u64 {
    fnv1a64_bytes(h, &v.to_le_bytes())
}

#[inline]
pub(crate) fn hash_usize(h: u64, v: usize) -> u64 {
    fnv1a64_bytes(h, &(v as u64).to_le_bytes())
}

#[inline]
pub(crate) fn hash_u8(h: u64, v: u8) -> u64 {
    fnv1a64_bytes(h, &[v])
}

#[inline]
pub(crate) fn hash_bool(h: u64, v: bool) -> u64 {
    hash_u8(h, v as u8)
}

#[inline]
pub(crate) fn hash_f32(h: u64, v: f32) -> u64 {
    let bits = if v == 0.0 { 0.0_f32.to_bits() } else { v.to_bits() };
    fnv1a64_bytes(h, &bits.to_le_bytes())
}

#[inline]
pub(crate) fn hash_str(h: u64, s: &str) -> u64 {
    let h = hash_usize(h, s.len());
    fnv1a64_bytes(h, s.as_bytes())
}

#[inline]
pub(crate) fn hash_color(h: u64, c: crate::math::Color) -> u64 {
    let h = hash_f32(h, c.r);
    let h = hash_f32(h, c.g);
    let h = hash_f32(h, c.b);
    hash_f32(h, c.a)
}

#[inline]
pub(crate) fn eval_f64(prop: &crate::reactive::Prop<f64>, t: f64, use_live: bool) -> f64 {
    if use_live { prop.value() } else { prop.at(t) }
}

#[inline]
pub(crate) fn eval_bool(prop: &crate::reactive::Prop<bool>, t: f64, use_live: bool) -> bool {
    if use_live { prop.value() } else { prop.at(t) }
}

#[inline]
pub(crate) fn eval_string(prop: &crate::reactive::Prop<String>, t: f64, use_live: bool) -> String {
    if use_live { prop.value() } else { prop.at(t) }
}

#[inline]
pub(crate) fn with_alpha(c: crate::math::Color, alpha: f32) -> crate::math::Color {
    crate::math::Color {
        r: c.r,
        g: c.g,
        b: c.b,
        a: alpha.clamp(0.0, 1.0),
    }
}

/// Implements `Deref<Target = Node3D>`, `IntoNode`, and chainable `Node3D` builder methods
/// for a typed 3D node handle wrapping a `node: Node3D` field.
macro_rules! impl_node_builders {
    ($ty:ty) => {
        impl std::ops::Deref for $ty {
            type Target = $crate::stage::Node3D;

            #[inline]
            fn deref(&self) -> &Self::Target {
                &self.node
            }
        }

        impl $crate::stage::IntoNode for $ty {
            #[inline]
            fn into_node(self) -> $crate::stage::Node3D {
                self.node
            }
        }

        impl $crate::stage::IntoNode for &$ty {
            #[inline]
            fn into_node(self) -> $crate::stage::Node3D {
                self.node.clone()
            }
        }

        impl $ty {
            #[inline]
            pub fn id(mut self, id: impl Into<String>) -> Self {
                self.node = self.node.id(id);
                self
            }

            #[inline]
            pub fn pos(mut self, x: f64, y: f64, z: f64) -> Self {
                self.node = self.node.pos(x, y, z);
                self
            }

            #[inline]
            pub fn at_xyz(mut self, x: f64, y: f64, z: f64) -> Self {
                self.node = self.node.at_xyz(x, y, z);
                self
            }

            #[inline]
            pub fn x(mut self, x: f64) -> Self {
                self.node = self.node.x(x);
                self
            }

            #[inline]
            pub fn y(mut self, y: f64) -> Self {
                self.node = self.node.y(y);
                self
            }

            #[inline]
            pub fn z(mut self, z: f64) -> Self {
                self.node = self.node.z(z);
                self
            }

            #[inline]
            pub fn rot(mut self, rx: f64, ry: f64, rz: f64) -> Self {
                self.node = self.node.rot(rx, ry, rz);
                self
            }

            #[inline]
            pub fn rot_x(mut self, rx: f64) -> Self {
                self.node = self.node.rot_x(rx);
                self
            }

            #[inline]
            pub fn rot_y(mut self, ry: f64) -> Self {
                self.node = self.node.rot_y(ry);
                self
            }

            #[inline]
            pub fn rot_z(mut self, rz: f64) -> Self {
                self.node = self.node.rot_z(rz);
                self
            }

            #[inline]
            pub fn uniform_scale(mut self, s: f64) -> Self {
                self.node = self.node.uniform_scale(s);
                self
            }

            #[inline]
            pub fn scale_xyz(mut self, sx: f64, sy: f64, sz: f64) -> Self {
                self.node = self.node.scale_xyz(sx, sy, sz);
                self
            }

            #[inline]
            pub fn size(mut self, width: f64, height: f64) -> Self {
                self.node = self.node.size(width, height);
                self
            }

            #[inline]
            pub fn opacity(mut self, opacity: f64) -> Self {
                self.node = self.node.opacity(opacity);
                self
            }

            #[inline]
            pub fn visible(mut self, visible: bool) -> Self {
                self.node = self.node.visible(visible);
                self
            }

            #[inline]
            pub fn hidden(mut self) -> Self {
                self.node = self.node.hidden();
                self
            }

            #[inline]
            pub fn emissive(mut self, emissive: f64) -> Self {
                self.node = self.node.emissive(emissive);
                self
            }

            #[inline]
            pub fn bloom_boost(mut self, boost: f64) -> Self {
                self.node = self.node.bloom_boost(boost);
                self
            }

            #[inline]
            pub fn render_order(mut self, order: i32) -> Self {
                self.node = self.node.render_order(order);
                self
            }

            #[inline]
            pub fn cast_shadow(mut self, cast: bool) -> Self {
                self.node = self.node.cast_shadow(cast);
                self
            }

            #[inline]
            pub fn dpr(mut self, dpr: f32) -> Self {
                self.node = self.node.dpr(dpr);
                self
            }

            #[inline]
            pub fn stylize(mut self, stylize: bool) -> Self {
                self.node = self.node.stylize(stylize);
                self
            }

            #[inline]
            pub fn glass(mut self, opts: $crate::stage::GlassOptions) -> Self {
                self.node = self.node.glass(opts);
                self
            }

            #[inline]
            pub fn oled(mut self, intensity: f32, pitch: f32) -> Self {
                self.node = self.node.oled(intensity, pitch);
                self
            }

            #[inline]
            pub fn oled_opts(mut self, opts: $crate::stage::OledOptions) -> Self {
                self.node = self.node.oled_opts(opts);
                self
            }
        }
    };
}

pub mod ambient_vfx;
pub mod audio_orb3d;
pub mod code_stream;
pub mod cursor3d;
pub mod ui_card;
pub mod video_plate;
pub mod window3d;

pub use ambient_vfx::{AmbientVfx, AmbientVfxPreset};
pub use audio_orb3d::{AudioOrb3D, AudioOrbBands, DEFAULT_AUDIO_ORB_PALETTE};
pub use code_stream::{
    CodeLanguage, CodeStream, CodeTheme, CodeToken, CodeTokenKind, Terminal3D, TerminalLine,
    TerminalLineKind, tokenize_code_line,
};
pub use cursor3d::{Cursor3D, CursorClickOptions, CursorMoveOptions, CursorTarget};
pub use ui_card::{UiCard, UiSurface};
pub use video_plate::VideoPlate;
pub use window3d::{Window3D, WindowChrome, WindowTheme};
