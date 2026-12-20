//! Core math, transforms, perceptual color (OKLab), deterministic PRNG, hashing, and easing.

use std::f64::consts::PI;

/// 2D single-precision vector.
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct Vec2 {
    pub x: f32,
    pub y: f32,
}

impl Vec2 {
    pub const ZERO: Self = Self { x: 0.0, y: 0.0 };

    #[inline]
    pub const fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }

    #[inline]
    pub fn dot(self, rhs: Self) -> f32 {
        self.x * rhs.x + self.y * rhs.y
    }

    #[inline]
    pub fn length(self) -> f32 {
        self.x.hypot(self.y)
    }

    #[inline]
    pub fn add(self, rhs: Self) -> Self {
        Self::new(self.x + rhs.x, self.y + rhs.y)
    }

    #[inline]
    pub fn sub(self, rhs: Self) -> Self {
        Self::new(self.x - rhs.x, self.y - rhs.y)
    }

    #[inline]
    pub fn scale(self, s: f32) -> Self {
        Self::new(self.x * s, self.y * s)
    }

    #[inline]
    pub fn normalize(self) -> Self {
        let len = self.length();
        if len < 1e-6 {
            Self::ZERO
        } else {
            Self::new(self.x / len, self.y / len)
        }
    }

    #[inline]
    pub fn lerp(self, to: Self, t: f32) -> Self {
        Self::new(self.x + (to.x - self.x) * t, self.y + (to.y - self.y) * t)
    }

    #[inline]
    pub const fn to_array(self) -> [f32; 2] {
        [self.x, self.y]
    }
}

impl From<(f32, f32)> for Vec2 {
    #[inline]
    fn from((x, y): (f32, f32)) -> Self {
        Self::new(x, y)
    }
}

impl From<[f32; 2]> for Vec2 {
    #[inline]
    fn from([x, y]: [f32; 2]) -> Self {
        Self::new(x, y)
    }
}

/// 3D single-precision vector.
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    pub const ZERO: Self = Self {
        x: 0.0,
        y: 0.0,
        z: 0.0,
    };
    pub const ONE: Self = Self {
        x: 1.0,
        y: 1.0,
        z: 1.0,
    };

    #[inline]
    pub const fn new(x: f32, y: f32, z: f32) -> Self {
        Self { x, y, z }
    }

    #[inline]
    pub fn dot(self, rhs: Self) -> f32 {
        self.x * rhs.x + self.y * rhs.y + self.z * rhs.z
    }

    #[inline]
    pub fn cross(self, rhs: Self) -> Self {
        Self::new(
            self.y * rhs.z - self.z * rhs.y,
            self.z * rhs.x - self.x * rhs.z,
            self.x * rhs.y - self.y * rhs.x,
        )
    }

    #[inline]
    pub fn length(self) -> f32 {
        (self.x * self.x + self.y * self.y + self.z * self.z).sqrt()
    }

    #[inline]
    pub fn normalize(self) -> Self {
        let len = self.length();
        if len < 1e-6 {
            Self::ZERO
        } else {
            Self::new(self.x / len, self.y / len, self.z / len)
        }
    }

    #[inline]
    pub fn add(self, rhs: Self) -> Self {
        Self::new(self.x + rhs.x, self.y + rhs.y, self.z + rhs.z)
    }

    #[inline]
    pub fn sub(self, rhs: Self) -> Self {
        Self::new(self.x - rhs.x, self.y - rhs.y, self.z - rhs.z)
    }

    #[inline]
    pub fn scale(self, s: f32) -> Self {
        Self::new(self.x * s, self.y * s, self.z * s)
    }

    #[inline]
    pub fn lerp(self, to: Self, t: f32) -> Self {
        Self::new(
            self.x + (to.x - self.x) * t,
            self.y + (to.y - self.y) * t,
            self.z + (to.z - self.z) * t,
        )
    }

    #[inline]
    pub const fn to_array(self) -> [f32; 3] {
        [self.x, self.y, self.z]
    }
}

impl From<(f32, f32, f32)> for Vec3 {
    #[inline]
    fn from((x, y, z): (f32, f32, f32)) -> Self {
        Self::new(x, y, z)
    }
}

impl From<[f32; 3]> for Vec3 {
    #[inline]
    fn from([x, y, z]: [f32; 3]) -> Self {
        Self::new(x, y, z)
    }
}

#[inline]
fn normalize_dir_f64(x: f64, y: f64, z: f64) -> [f64; 3] {
    let len = (x * x + y * y + z * z).sqrt();
    if len < 1e-6 {
        [0.0, 0.0, -1.0]
    } else {
        [x / len, y / len, z / len]
    }
}

#[inline]
fn cross_f64(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// Column-major 4x4 transformation matrix compatible with WGSL `mat4x4<f32>`.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Mat4(pub [f32; 16]);

impl Default for Mat4 {
    fn default() -> Self {
        Self::identity()
    }
}

impl Mat4 {
    #[inline]
    pub const fn identity() -> Self {
        Self([
            1.0, 0.0, 0.0, 0.0, //
            0.0, 1.0, 0.0, 0.0, //
            0.0, 0.0, 1.0, 0.0, //
            0.0, 0.0, 0.0, 1.0, //
        ])
    }

    pub fn multiply(&self, rhs: &Mat4) -> Mat4 {
        let a = &self.0;
        let b = &rhs.0;
        let mut out = [0.0f32; 16];
        for col in 0..4 {
            let b0 = b[col * 4];
            let b1 = b[col * 4 + 1];
            let b2 = b[col * 4 + 2];
            let b3 = b[col * 4 + 3];
            out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
            out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
            out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
            out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
        }
        Mat4(out)
    }

    /// Builds column-major `T(t) * Rz(rot_deg.z) * Ry(rot_deg.y) * Rx(rot_deg.x) * S(s)`.
    pub fn from_trs(t: Vec3, rot_deg: Vec3, s: Vec3) -> Mat4 {
        let deg = PI / 180.0;
        let rx = rot_deg.x as f64 * deg;
        let ry = rot_deg.y as f64 * deg;
        let rz = rot_deg.z as f64 * deg;

        let (sin_x, cx) = rx.sin_cos();
        let (sin_y, cy) = ry.sin_cos();
        let (sin_z, cz) = rz.sin_cos();

        // R = Rz * Ry * Rx
        let r00 = cz * cy;
        let r10 = sin_z * cy;
        let r20 = -sin_y;

        let r01 = cz * sin_y * sin_x - sin_z * cx;
        let r11 = sin_z * sin_y * sin_x + cz * cx;
        let r21 = cy * sin_x;

        let r02 = cz * sin_y * cx + sin_z * sin_x;
        let r12 = sin_z * sin_y * cx - cz * sin_x;
        let r22 = cy * cx;

        let sx = s.x as f64;
        let sy = s.y as f64;
        let sz = s.z as f64;

        Mat4([
            (r00 * sx) as f32,
            (r10 * sx) as f32,
            (r20 * sx) as f32,
            0.0,
            (r01 * sy) as f32,
            (r11 * sy) as f32,
            (r21 * sy) as f32,
            0.0,
            (r02 * sz) as f32,
            (r12 * sz) as f32,
            (r22 * sz) as f32,
            0.0,
            t.x,
            t.y,
            t.z,
            1.0,
        ])
    }

    /// Transforms `(p.x, p.y, p.z, 1)` returning `[x, y, z, w]`.
    #[inline]
    pub fn transform_point(&self, p: Vec3) -> [f32; 4] {
        let m = &self.0;
        [
            m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
            m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
            m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
            m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15],
        ]
    }

    /// Exact column-major 4x4 cofactor inverse. Returns identity if singular (`|det| < 1e-12`).
    pub fn invert(&self) -> Mat4 {
        let m = &self.0;
        let (a00, a01, a02, a03) = (m[0], m[1], m[2], m[3]);
        let (a10, a11, a12, a13) = (m[4], m[5], m[6], m[7]);
        let (a20, a21, a22, a23) = (m[8], m[9], m[10], m[11]);
        let (a30, a31, a32, a33) = (m[12], m[13], m[14], m[15]);

        let b00 = a00 * a11 - a01 * a10;
        let b01 = a00 * a12 - a02 * a10;
        let b02 = a00 * a13 - a03 * a10;
        let b03 = a01 * a12 - a02 * a11;
        let b04 = a01 * a13 - a03 * a11;
        let b05 = a02 * a13 - a03 * a12;
        let b06 = a20 * a31 - a21 * a30;
        let b07 = a20 * a32 - a22 * a30;
        let b08 = a20 * a33 - a23 * a30;
        let b09 = a21 * a32 - a22 * a31;
        let b10 = a21 * a33 - a23 * a31;
        let b11 = a22 * a33 - a23 * a32;

        let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
        if !det.is_finite() || det.abs() < 1e-12 {
            return Mat4::identity();
        }

        let inv_det = 1.0 / det;
        Mat4([
            (a11 * b11 - a12 * b10 + a13 * b09) * inv_det,
            (a02 * b10 - a01 * b11 - a03 * b09) * inv_det,
            (a31 * b05 - a32 * b04 + a33 * b03) * inv_det,
            (a22 * b04 - a21 * b05 - a23 * b03) * inv_det,
            (a12 * b08 - a10 * b11 - a13 * b07) * inv_det,
            (a00 * b11 - a02 * b08 + a03 * b07) * inv_det,
            (a32 * b02 - a30 * b05 - a33 * b01) * inv_det,
            (a20 * b05 - a22 * b02 + a23 * b01) * inv_det,
            (a10 * b10 - a11 * b08 + a13 * b06) * inv_det,
            (a01 * b08 - a00 * b10 - a03 * b06) * inv_det,
            (a30 * b04 - a31 * b02 + a33 * b00) * inv_det,
            (a21 * b02 - a20 * b04 - a23 * b00) * inv_det,
            (a11 * b07 - a10 * b09 - a12 * b06) * inv_det,
            (a00 * b09 - a01 * b07 + a02 * b06) * inv_det,
            (a31 * b01 - a30 * b03 - a32 * b00) * inv_det,
            (a20 * b03 - a21 * b01 + a22 * b00) * inv_det,
        ])
    }

    /// Right-handed lookAt view matrix (column-major, +Y up, camera looks down -Z).
    pub fn look_at(eye: Vec3, target: Vec3, up: Vec3) -> Mat4 {
        let ex = eye.x as f64;
        let ey = eye.y as f64;
        let ez = eye.z as f64;
        let fwd = normalize_dir_f64(target.x as f64 - ex, target.y as f64 - ey, target.z as f64 - ez);
        let z = [-fwd[0], -fwd[1], -fwd[2]];

        let mut r = cross_f64([up.x as f64, up.y as f64, up.z as f64], z);
        if (r[0] * r[0] + r[1] * r[1] + r[2] * r[2]).sqrt() < 1e-5 {
            // Fall back cleanly when `up` is collinear with forward.
            let alt_up = if z[1].abs() > 0.9 {
                [0.0, 0.0, -1.0]
            } else {
                [0.0, 1.0, 0.0]
            };
            r = cross_f64(alt_up, z);
        }
        r = normalize_dir_f64(r[0], r[1], r[2]);
        let u = cross_f64(z, r);

        Mat4([
            r[0] as f32,
            u[0] as f32,
            z[0] as f32,
            0.0,
            r[1] as f32,
            u[1] as f32,
            z[1] as f32,
            0.0,
            r[2] as f32,
            u[2] as f32,
            z[2] as f32,
            0.0,
            -(r[0] * ex + r[1] * ey + r[2] * ez) as f32,
            -(u[0] * ex + u[1] * ey + u[2] * ez) as f32,
            -(z[0] * ex + z[1] * ey + z[2] * ez) as f32,
            1.0,
        ])
    }

    /// Right-handed WebGPU perspective projection matrix (clip-space Z in `[0, 1]`).
    pub fn perspective_webgpu(fov_deg: f32, aspect: f32, near: f32, far: f32) -> Mat4 {
        let safe_aspect = if aspect.is_finite() {
            aspect.max(0.1)
        } else {
            16.0 / 9.0
        } as f64;
        let safe_near = (near as f64).max(0.1);
        let safe_far = (far as f64).max(safe_near + 1.0);
        let fov_clamped = clamp(fov_deg as f64, 5.0, 160.0);
        let f = 1.0 / (fov_clamped * PI / 360.0).tan();
        let nf = 1.0 / (safe_near - safe_far);

        let mut out = [0.0f32; 16];
        out[0] = (f / safe_aspect) as f32;
        out[5] = f as f32;
        out[10] = (safe_far * nf) as f32;
        out[11] = -1.0;
        out[14] = (safe_far * safe_near * nf) as f32;
        Mat4(out)
    }

    /// View-space roll (degrees) and XY screen-shake offset.
    pub fn view_roll_and_offset(roll_deg: f32, ox: f32, oy: f32) -> Mat4 {
        let rad = roll_deg as f64 * PI / 180.0;
        let (s, c) = rad.sin_cos();
        let mut out = [0.0f32; 16];
        out[0] = c as f32;
        out[1] = s as f32;
        out[4] = (-s) as f32;
        out[5] = c as f32;
        out[10] = 1.0;
        out[12] = ox;
        out[13] = oy;
        out[15] = 1.0;
        Mat4(out)
    }
}

#[inline]
pub fn clamp(v: f64, min: f64, max: f64) -> f64 {
    if v < min {
        min
    } else if v > max {
        max
    } else {
        v
    }
}

#[inline]
pub fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

#[inline]
pub fn srgb_to_linear(x: f32) -> f32 {
    let c = x.clamp(0.0, 1.0);
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[inline]
pub fn linear_to_srgb(x: f32) -> f32 {
    let c = x.clamp(0.0, 1.0);
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

#[inline]
fn srgb_to_linear_f64(x: f64) -> f64 {
    let c = clamp(x, 0.0, 1.0);
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[inline]
fn linear_to_srgb_f64(x: f64) -> f64 {
    let c = clamp(x, 0.0, 1.0);
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

/// sRGB color with components in `[0, 1]`.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Color {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

impl Default for Color {
    fn default() -> Self {
        Self::TRANSPARENT
    }
}

impl Color {
    pub const WHITE: Self = Self {
        r: 1.0,
        g: 1.0,
        b: 1.0,
        a: 1.0,
    };
    pub const BLACK: Self = Self {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 1.0,
    };
    pub const TRANSPARENT: Self = Self {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 0.0,
    };

    #[inline]
    pub const fn rgb(r: u8, g: u8, b: u8) -> Self {
        Self {
            r: r as f32 / 255.0,
            g: g as f32 / 255.0,
            b: b as f32 / 255.0,
            a: 1.0,
        }
    }

    #[inline]
    pub const fn rgba(r: u8, g: u8, b: u8, a: f32) -> Self {
        Self {
            r: r as f32 / 255.0,
            g: g as f32 / 255.0,
            b: b as f32 / 255.0,
            a,
        }
    }

    /// Parses `#RGB`, `#RGBA`, `#RRGGBB`, or `#RRGGBBAA` (leading `#` optional).
    pub fn from_hex(s: &str) -> Self {
        let clean = s.trim().trim_start_matches('#');
        let bytes = clean.as_bytes();
        let hex_digit = |b: u8| -> Option<u8> {
            match b {
                b'0'..=b'9' => Some(b - b'0'),
                b'a'..=b'f' => Some(b - b'a' + 10),
                b'A'..=b'F' => Some(b - b'A' + 10),
                _ => None,
            }
        };
        let pair = |hi: u8, lo: u8| -> Option<f32> {
            Some(((hex_digit(hi)? << 4) | hex_digit(lo)?) as f32 / 255.0)
        };
        let parsed = match bytes.len() {
            3 => (|| {
                Some(Self {
                    r: pair(bytes[0], bytes[0])?,
                    g: pair(bytes[1], bytes[1])?,
                    b: pair(bytes[2], bytes[2])?,
                    a: 1.0,
                })
            })(),
            4 => (|| {
                Some(Self {
                    r: pair(bytes[0], bytes[0])?,
                    g: pair(bytes[1], bytes[1])?,
                    b: pair(bytes[2], bytes[2])?,
                    a: pair(bytes[3], bytes[3])?,
                })
            })(),
            6 => (|| {
                Some(Self {
                    r: pair(bytes[0], bytes[1])?,
                    g: pair(bytes[2], bytes[3])?,
                    b: pair(bytes[4], bytes[5])?,
                    a: 1.0,
                })
            })(),
            8 => (|| {
                Some(Self {
                    r: pair(bytes[0], bytes[1])?,
                    g: pair(bytes[2], bytes[3])?,
                    b: pair(bytes[4], bytes[5])?,
                    a: pair(bytes[6], bytes[7])?,
                })
            })(),
            _ => None,
        };
        parsed.unwrap_or(Self::BLACK)
    }

    /// Parses `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, `rgb(...)`, `rgba(...)`, and basic keywords.
    pub fn from_css(s: &str) -> Self {
        let trimmed = s.trim();
        if trimmed.starts_with('#') {
            return Self::from_hex(trimmed);
        }
        let lower = trimmed.to_ascii_lowercase();
        match lower.as_str() {
            "transparent" => return Self::TRANSPARENT,
            "white" => return Self::WHITE,
            "black" => return Self::BLACK,
            _ => {}
        }
        let is_rgba = lower.starts_with("rgba(");
        let is_rgb = lower.starts_with("rgb(");
        if (is_rgba || is_rgb) && lower.ends_with(')') {
            let inner = if is_rgba {
                &lower[5..lower.len() - 1]
            } else {
                &lower[4..lower.len() - 1]
            };
            // Support both legacy comma syntax and modern space/slash syntax.
            let (rgb_part, slash_alpha) = match inner.split_once('/') {
                Some((rgb, a)) => (rgb, Some(a.trim())),
                None => (inner, None),
            };
            let parts: Vec<&str> = if rgb_part.contains(',') {
                rgb_part.split(',').map(str::trim).collect()
            } else {
                rgb_part.split_whitespace().collect()
            };
            let parse_chan = |tok: &str| -> Option<f32> {
                if let Some(pct) = tok.strip_suffix('%') {
                    pct.trim().parse::<f32>().ok().map(|v| (v / 100.0).clamp(0.0, 1.0))
                } else {
                    tok.parse::<f32>().ok().map(|v| (v / 255.0).clamp(0.0, 1.0))
                }
            };
            let parse_alpha = |tok: &str| -> Option<f32> {
                if let Some(pct) = tok.strip_suffix('%') {
                    pct.trim().parse::<f32>().ok().map(|v| (v / 100.0).clamp(0.0, 1.0))
                } else {
                    tok.parse::<f32>().ok().map(|v| v.clamp(0.0, 1.0))
                }
            };
            if parts.len() >= 3
                && let (Some(r), Some(g), Some(b)) =
                    (parse_chan(parts[0]), parse_chan(parts[1]), parse_chan(parts[2]))
            {
                let a = slash_alpha
                    .and_then(parse_alpha)
                    .or_else(|| parts.get(3).and_then(|s| parse_alpha(s)))
                    .unwrap_or(1.0);
                return Self { r, g, b, a };
            }
        }
        Self::from_hex(trimmed)
    }

    #[inline]
    pub fn to_linear_rgb(&self) -> [f32; 3] {
        [
            srgb_to_linear(self.r),
            srgb_to_linear(self.g),
            srgb_to_linear(self.b),
        ]
    }

    #[inline]
    pub fn to_linear_rgba(&self) -> [f32; 4] {
        [
            srgb_to_linear(self.r),
            srgb_to_linear(self.g),
            srgb_to_linear(self.b),
            self.a.clamp(0.0, 1.0),
        ]
    }

    #[inline]
    pub fn to_rgba8(&self) -> [u8; 4] {
        let to_u8 = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        [to_u8(self.r), to_u8(self.g), to_u8(self.b), to_u8(self.a)]
    }

    #[inline]
    pub const fn to_srgb_rgb(&self) -> [f32; 3] {
        [self.r, self.g, self.b]
    }

    pub fn to_hex(&self) -> String {
        let [r, g, b, a] = self.to_rgba8();
        if a == 255 {
            format!("#{r:02x}{g:02x}{b:02x}")
        } else {
            format!("#{r:02x}{g:02x}{b:02x}{a:02x}")
        }
    }

    #[inline]
    pub const fn with_alpha(self, a: f32) -> Self {
        Self { a, ..self }
    }

    /// Converts sRGB color to Björn Ottosson's OKLab `[L, a, b, alpha]`.
    pub fn to_oklab(self) -> [f32; 4] {
        let lr = srgb_to_linear_f64(self.r as f64);
        let lg = srgb_to_linear_f64(self.g as f64);
        let lb = srgb_to_linear_f64(self.b as f64);
        let l = (0.412_221_470_8 * lr + 0.536_332_536_3 * lg + 0.051_445_992_9 * lb).cbrt();
        let m = (0.211_903_498_2 * lr + 0.680_699_545_1 * lg + 0.107_396_956_6 * lb).cbrt();
        let s = (0.088_302_461_9 * lr + 0.281_718_837_6 * lg + 0.629_978_700_5 * lb).cbrt();
        [
            (0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s) as f32,
            (1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s) as f32,
            (0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s) as f32,
            clamp(self.a as f64, 0.0, 1.0) as f32,
        ]
    }

    /// Converts OKLab `(L, a, b, alpha)` back to clamped sRGB `Color`.
    pub fn from_oklab(l_cap: f32, a: f32, b: f32, alpha: f32) -> Color {
        let l_cap = l_cap as f64;
        let a = a as f64;
        let b = b as f64;
        let l_ = l_cap + 0.396_337_777_4 * a + 0.215_803_757_3 * b;
        let m_ = l_cap - 0.105_561_345_8 * a - 0.063_854_172_8 * b;
        let s_ = l_cap - 0.089_484_177_5 * a - 1.291_485_548 * b;
        let l = l_ * l_ * l_;
        let m = m_ * m_ * m_;
        let s = s_ * s_ * s_;
        let r = linear_to_srgb_f64(4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s);
        let g = linear_to_srgb_f64(-1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s);
        let bl = linear_to_srgb_f64(-0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701 * s);
        Color {
            r: r as f32,
            g: g as f32,
            b: bl as f32,
            a: alpha.clamp(0.0, 1.0),
        }
    }

    /// Perceptually uniform OKLab color interpolation (`t` is unclamped for spring overshoots).
    pub fn lerp_oklab(a: Color, b: Color, t: f32) -> Color {
        let lab0 = a.to_oklab();
        let lab1 = b.to_oklab();
        Color::from_oklab(
            lab0[0] + (lab1[0] - lab0[0]) * t,
            lab0[1] + (lab1[1] - lab0[1]) * t,
            lab0[2] + (lab1[2] - lab0[2]) * t,
            (lab0[3] + (lab1[3] - lab0[3]) * t).clamp(0.0, 1.0),
        )
    }
}

impl From<&str> for Color {
    #[inline]
    fn from(s: &str) -> Self {
        Self::from_css(s)
    }
}

impl From<String> for Color {
    #[inline]
    fn from(s: String) -> Self {
        Self::from_css(&s)
    }
}

/// FNV-1a 32-bit hash.
pub fn fnv1a32(bytes: &[u8]) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for &b in bytes {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

/// Lowercase 8-char zero-padded hex FNV-1a 32-bit hash (matches `src/blocks/utils.ts`).
pub fn fnv1a32_hex(s: &str) -> String {
    format!("{:08x}", fnv1a32(s.as_bytes()))
}

/// FNV-1a 64-bit hash.
pub fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// Deterministic seeded Mulberry32 PRNG matching `src/math.ts`.
#[derive(Clone, Debug)]
pub struct Mulberry32 {
    state: u32,
}

impl Mulberry32 {
    #[inline]
    pub const fn new(seed: u32) -> Self {
        Self { state: seed }
    }

    #[inline]
    pub fn next_f64(&mut self) -> f64 {
        self.state = self.state.wrapping_add(0x6d2b_79f5);
        let a = self.state;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        ((t ^ (t >> 14)) as f64) / 4_294_967_296.0
    }

    #[inline]
    pub fn next_f32(&mut self) -> f32 {
        self.next_f64() as f32
    }
}

/// Damped harmonic oscillator parameters.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct SpringConfig {
    pub stiffness: f64,
    pub damping: f64,
    pub mass: f64,
}

impl SpringConfig {
    pub const DEFAULT: Self = Self {
        stiffness: 210.0,
        damping: 24.0,
        mass: 1.0,
    };
    pub const SNAPPY: Self = Self {
        stiffness: 360.0,
        damping: 30.0,
        mass: 0.9,
    };
    pub const BOUNCY: Self = Self {
        stiffness: 240.0,
        damping: 16.0,
        mass: 1.0,
    };
    pub const GENTLE: Self = Self {
        stiffness: 130.0,
        damping: 22.0,
        mass: 1.1,
    };

    #[inline]
    pub const fn new(stiffness: f64, damping: f64, mass: f64) -> Self {
        Self {
            stiffness,
            damping,
            mass,
        }
    }
}

impl Default for SpringConfig {
    fn default() -> Self {
        Self::DEFAULT
    }
}

/// Easing curves supported by timelines and interpolation helpers.
#[derive(Copy, Clone, Debug, PartialEq)]
pub enum Ease {
    Linear,
    InQuad,
    OutQuad,
    InOutQuad,
    InCubic,
    OutCubic,
    InOutCubic,
    InQuart,
    OutQuart,
    InOutQuart,
    InQuint,
    OutQuint,
    InOutQuint,
    InExpo,
    OutExpo,
    InOutExpo,
    InSine,
    OutSine,
    InOutSine,
    InBack,
    OutBack,
    InOutBack,
    MinimumJerk,
    Spring(SpringConfig),
    Bezier(f64, f64, f64, f64),
}

impl Default for Ease {
    fn default() -> Self {
        Self::OutCubic
    }
}

impl Ease {
    #[inline]
    pub const fn spring() -> Self {
        Self::Spring(SpringConfig::DEFAULT)
    }

    #[inline]
    pub const fn spring_snappy() -> Self {
        Self::Spring(SpringConfig::SNAPPY)
    }

    #[inline]
    pub const fn spring_bouncy() -> Self {
        Self::Spring(SpringConfig::BOUNCY)
    }

    #[inline]
    pub const fn spring_gentle() -> Self {
        Self::Spring(SpringConfig::GENTLE)
    }

    #[inline]
    pub const fn is_spring(&self) -> bool {
        matches!(self, Self::Spring(_))
    }

    #[inline]
    pub const fn spring_config(&self) -> Option<SpringConfig> {
        match *self {
            Self::Spring(cfg) => Some(cfg),
            _ => None,
        }
    }
}

/// Analytical damped harmonic oscillator starting at `x(0) = 0, v(0) = 0 -> target 1`.
pub fn solve_spring(t_sec: f64, cfg: SpringConfig) -> f64 {
    if t_sec <= 0.0 {
        return 0.0;
    }
    let k = cfg.stiffness;
    let c = cfg.damping;
    let m = cfg.mass;

    let w0 = (k / m).sqrt();
    let zeta = c / (2.0 * (k * m).sqrt());

    if zeta < 1.0 {
        let wd = w0 * (1.0 - zeta * zeta).sqrt();
        let env = (-zeta * w0 * t_sec).exp();
        let val = 1.0 - env * ((wd * t_sec).cos() + ((zeta * w0) / wd) * (wd * t_sec).sin());
        if (1.0 - val).abs() < 1e-4 && env < 1e-4 {
            1.0
        } else {
            val
        }
    } else if (zeta - 1.0).abs() < 1e-4 {
        let env = (-w0 * t_sec).exp();
        1.0 - env * (1.0 + w0 * t_sec)
    } else {
        let sq = (zeta * zeta - 1.0).sqrt();
        let r1 = -w0 * (zeta - sq);
        let r2 = -w0 * (zeta + sq);
        let c2 = r1 / (r1 - r2);
        let c1 = 1.0 - c2;
        1.0 - (c1 * (r1 * t_sec).exp() + c2 * (r2 * t_sec).exp())
    }
}

/// Estimates natural settling duration (seconds) for an analytical spring to decay below `0.002`.
pub fn estimate_spring_duration(cfg: SpringConfig) -> f64 {
    let k = cfg.stiffness;
    let c = cfg.damping;
    let m = cfg.mass;
    let w0 = (k / m).sqrt();
    let zeta = c / (2.0 * (k * m).sqrt());
    let eps = 0.002_f64;
    let dur = if zeta < 1.0 {
        -eps.ln() / (zeta * w0).max(1e-4)
    } else if (zeta - 1.0).abs() < 1e-4 {
        (-eps.ln() + 1.5) / w0.max(1e-4)
    } else {
        let slow_rate = w0 * (zeta - (zeta * zeta - 1.0).sqrt());
        -eps.ln() / slow_rate.max(1e-4)
    };
    clamp(dur, 0.15, 4.0)
}

/// Exact closed-form analytical damped harmonic oscillator step for live 60-340 Hz springs.
pub fn step_spring_scalar(
    pos: f64,
    vel: f64,
    target: f64,
    dt: f64,
    cfg: SpringConfig,
) -> (f64, f64) {
    let d0 = pos - target;
    if d0.abs() < 1e-4 && vel.abs() < 1e-4 {
        return (target, 0.0);
    }
    let k = cfg.stiffness;
    let c = cfg.damping;
    let m = cfg.mass;
    let w0 = (k / m).sqrt();
    let zeta = c / (2.0 * (k * m).sqrt());

    let (d, v) = if zeta < 1.0 - 1e-4 {
        let wd = w0 * (1.0 - zeta * zeta).sqrt();
        let decay = (-zeta * w0 * dt).exp();
        let (sin, cos) = (wd * dt).sin_cos();
        let a = d0;
        let b = (vel + zeta * w0 * d0) / wd;
        let d = decay * (a * cos + b * sin);
        let v = decay * ((-zeta * w0 * a + wd * b) * cos + (-zeta * w0 * b - wd * a) * sin);
        (d, v)
    } else if (zeta - 1.0).abs() <= 1e-4 {
        let decay = (-w0 * dt).exp();
        let a = d0;
        let b = vel + w0 * d0;
        let d = decay * (a + b * dt);
        let v = decay * (b - w0 * (a + b * dt));
        (d, v)
    } else {
        let sq = (zeta * zeta - 1.0).sqrt();
        let r1 = -w0 * (zeta - sq);
        let r2 = -w0 * (zeta + sq);
        let c2 = (vel - r1 * d0) / (r2 - r1);
        let c1 = d0 - c2;
        let e1 = (r1 * dt).exp();
        let e2 = (r2 * dt).exp();
        let d = c1 * e1 + c2 * e2;
        let v = c1 * r1 * e1 + c2 * r2 * e2;
        (d, v)
    };

    if d.abs() < 1e-4 && v.abs() < 1e-4 {
        (target, 0.0)
    } else {
        (target + d, v)
    }
}

/// Evaluates a CSS `cubic-bezier(x1, y1, x2, y2)` curve via Newton-Raphson with bisection fallback.
pub fn solve_cubic_bezier(u: f64, x1: f64, y1: f64, x2: f64, y2: f64) -> f64 {
    let x = clamp(u, 0.0, 1.0);
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let ax = 3.0 * x1 - 3.0 * x2 + 1.0;
    let bx = 3.0 * x2 - 6.0 * x1;
    let cx = 3.0 * x1;
    let sample_x = |t: f64| ((ax * t + bx) * t + cx) * t;
    let sample_deriv_x = |t: f64| (3.0 * ax * t + 2.0 * bx) * t + cx;

    let mut t = x;
    for _ in 0..6 {
        let err = sample_x(t) - x;
        if err.abs() < 1e-5 {
            break;
        }
        let d = sample_deriv_x(t);
        if d.abs() < 1e-6 {
            break;
        }
        t = clamp(t - err / d, 0.0, 1.0);
    }

    if (sample_x(t) - x).abs() > 1e-4 {
        let mut lo = 0.0;
        let mut hi = 1.0;
        t = x;
        for _ in 0..12 {
            let mid = (lo + hi) * 0.5;
            if sample_x(mid) < x {
                lo = mid;
            } else {
                hi = mid;
            }
            t = mid;
        }
    }

    let ay = 3.0 * y1 - 3.0 * y2 + 1.0;
    let by = 3.0 * y2 - 6.0 * y1;
    let cy = 3.0 * y1;
    ((ay * t + by) * t + cy) * t
}

/// Evaluates an easing function at normalized progress `u` (and optional real `elapsed_sec` for springs).
pub fn apply_easing(u: f64, ease: Ease, elapsed_sec: Option<f64>) -> f64 {
    let t = clamp(u, 0.0, 1.0);
    match ease {
        Ease::Linear => t,
        Ease::InQuad => t * t,
        Ease::OutQuad => 1.0 - (1.0 - t) * (1.0 - t),
        Ease::InOutQuad => {
            if t < 0.5 {
                2.0 * t * t
            } else {
                1.0 - (-2.0 * t + 2.0).powi(2) / 2.0
            }
        }
        Ease::InCubic => t * t * t,
        Ease::OutCubic => {
            let inv = 1.0 - t;
            1.0 - inv * inv * inv
        }
        Ease::InOutCubic => {
            if t < 0.5 {
                4.0 * t * t * t
            } else {
                1.0 - (-2.0 * t + 2.0).powi(3) / 2.0
            }
        }
        Ease::InQuart => t * t * t * t,
        Ease::OutQuart => {
            let inv = 1.0 - t;
            1.0 - inv * inv * inv * inv
        }
        Ease::InOutQuart => {
            if t < 0.5 {
                8.0 * t * t * t * t
            } else {
                1.0 - (-2.0 * t + 2.0).powi(4) / 2.0
            }
        }
        Ease::InQuint => t * t * t * t * t,
        Ease::OutQuint => {
            let inv = 1.0 - t;
            1.0 - inv * inv * inv * inv * inv
        }
        Ease::InOutQuint => {
            if t < 0.5 {
                16.0 * t * t * t * t * t
            } else {
                1.0 - (-2.0 * t + 2.0).powi(5) / 2.0
            }
        }
        Ease::InExpo => {
            if t == 0.0 {
                0.0
            } else {
                2.0_f64.powf(10.0 * t - 10.0)
            }
        }
        Ease::OutExpo => {
            if t == 1.0 {
                1.0
            } else {
                1.0 - 2.0_f64.powf(-10.0 * t)
            }
        }
        Ease::InOutExpo => {
            if t == 0.0 || t == 1.0 {
                t
            } else if t < 0.5 {
                2.0_f64.powf(20.0 * t - 10.0) / 2.0
            } else {
                (2.0 - 2.0_f64.powf(-20.0 * t + 10.0)) / 2.0
            }
        }
        Ease::InSine => 1.0 - (t * PI / 2.0).cos(),
        Ease::OutSine => (t * PI / 2.0).sin(),
        Ease::InOutSine => -((PI * t).cos() - 1.0) / 2.0,
        Ease::InBack => {
            let c1 = 1.70158;
            let c3 = c1 + 1.0;
            c3 * t * t * t - c1 * t * t
        }
        Ease::OutBack => {
            let c1 = 1.70158;
            let c3 = c1 + 1.0;
            let d = t - 1.0;
            1.0 + c3 * d * d * d + c1 * d * d
        }
        Ease::InOutBack => {
            let c1 = 1.70158;
            let c2 = c1 * 1.525;
            if t < 0.5 {
                ((2.0 * t).powi(2) * ((c2 + 1.0) * 2.0 * t - c2)) / 2.0
            } else {
                ((2.0 * t - 2.0).powi(2) * ((c2 + 1.0) * (t * 2.0 - 2.0) + c2) + 2.0) / 2.0
            }
        }
        Ease::MinimumJerk => t * t * t * (t * (6.0 * t - 15.0) + 10.0),
        Ease::Spring(cfg) => {
            let sec = elapsed_sec.unwrap_or(t * 0.85);
            solve_spring(sec, cfg)
        }
        Ease::Bezier(x1, y1, x2, y2) => solve_cubic_bezier(t, x1, y1, x2, y2),
    }
}

/// Maps `input` from `in_range` to `out_range` with easing.
pub fn interpolate(input: f64, in_range: (f64, f64), out_range: (f64, f64), ease: Ease) -> f64 {
    let (i0, i1) = in_range;
    let (o0, o1) = out_range;
    if i1 == i0 {
        return if input >= i1 { o1 } else { o0 };
    }
    let raw = (input - i0) / (i1 - i0);
    if raw <= 0.0 {
        return o0;
    }
    if raw >= 1.0 && !ease.is_spring() {
        return o1;
    }
    let e = apply_easing(raw, ease, Some((input - i0).max(0.0)));
    lerp(o0, o1, e)
}

/// Quadratic arc point for natural cursor glides between two waypoints.
pub fn quadratic_arc_point(
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    u: f64,
    arc_factor: f64,
) -> (f64, f64) {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let dist = dx.hypot(dy);
    if dist < 1e-3 {
        return (x1, y1);
    }
    let bow = (dist * arc_factor).min(44.0) * if dx >= 0.0 { -1.0 } else { 1.0 };
    let nx = -dy / dist;
    let ny = dx / dist;
    let cx = (x0 + x1) * 0.5 + nx * bow;
    let cy = (y0 + y1) * 0.5 + ny * bow;
    let inv = 1.0 - u;
    (
        inv * inv * x0 + 2.0 * inv * u * cx + u * u * x1,
        inv * inv * y0 + 2.0 * inv * u * cy + u * u * y1,
    )
}

/// Sampled point, tangent angle (radians), and total arc length along a polyline.
#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct PolylineSample {
    pub x: f64,
    pub y: f64,
    pub angle: f64,
    pub total_length: f64,
}

/// Measures total length and samples point/tangent along `points` at `progress` in `[0, 1]`.
pub fn sample_polyline(points: &[(f64, f64)], progress: f64) -> PolylineSample {
    if points.is_empty() {
        return PolylineSample::default();
    }
    if points.len() == 1 {
        return PolylineSample {
            x: points[0].0,
            y: points[0].1,
            angle: 0.0,
            total_length: 0.0,
        };
    }

    let mut seg_lengths = Vec::with_capacity(points.len() - 1);
    let mut total_length = 0.0;
    for pair in points.windows(2) {
        let l = (pair[1].0 - pair[0].0).hypot(pair[1].1 - pair[0].1);
        seg_lengths.push(l);
        total_length += l;
    }
    if total_length == 0.0 {
        return PolylineSample {
            x: points[0].0,
            y: points[0].1,
            angle: 0.0,
            total_length: 0.0,
        };
    }

    let target = clamp(progress, 0.0, 1.0) * total_length;
    let mut acc = 0.0;
    let last_idx = seg_lengths.len() - 1;
    for (i, &seg) in seg_lengths.iter().enumerate() {
        if acc + seg >= target || i == last_idx {
            let local = if seg > 0.0 {
                clamp((target - acc) / seg, 0.0, 1.0)
            } else {
                1.0
            };
            let (x0, y0) = points[i];
            let (x1, y1) = points[i + 1];
            return PolylineSample {
                x: lerp(x0, x1, local),
                y: lerp(y0, y1, local),
                angle: (y1 - y0).atan2(x1 - x0),
                total_length,
            };
        }
        acc += seg;
    }

    let last = points[points.len() - 1];
    let prev = points[points.len() - 2];
    PolylineSample {
        x: last.0,
        y: last.1,
        angle: (last.1 - prev.1).atan2(last.0 - prev.0),
        total_length,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() < eps
    }

    #[test]
    fn mat4_trs_invert_roundtrip() {
        let m = Mat4::from_trs(
            Vec3::new(120.0, -45.0, 310.0),
            Vec3::new(15.0, -32.0, 8.0),
            Vec3::new(1.5, 0.8, 2.2),
        );
        let inv = m.invert();
        let prod = m.multiply(&inv);
        let id = Mat4::identity();
        for i in 0..16 {
            assert!(
                (prod.0[i] - id.0[i]).abs() < 1e-4,
                "idx {i}: {} vs {}",
                prod.0[i],
                id.0[i]
            );
        }
    }

    #[test]
    fn mat4_singular_invert_returns_identity() {
        let zero = Mat4([0.0; 16]);
        assert_eq!(zero.invert(), Mat4::identity());
    }

    #[test]
    fn mat4_look_at_and_perspective_webgpu() {
        let v = Mat4::look_at(Vec3::new(0.0, 0.0, 1000.0), Vec3::ZERO, Vec3::new(0.0, 1.0, 0.0));
        let p_view = v.transform_point(Vec3::ZERO);
        assert!((p_view[0]).abs() < 1e-4);
        assert!((p_view[1]).abs() < 1e-4);
        assert!((p_view[2] - (-1000.0)).abs() < 1e-3);

        // Collinear up vector fallback should stay finite.
        let v_top = Mat4::look_at(Vec3::new(0.0, 100.0, 0.0), Vec3::ZERO, Vec3::new(0.0, 1.0, 0.0));
        assert!(v_top.0.iter().all(|c| c.is_finite()));

        // Near maps to NDC z = 0, far maps to NDC z = 1 in WebGPU clip space.
        let proj = Mat4::perspective_webgpu(45.0, 16.0 / 9.0, 10.0, 1000.0);
        let near_clip = proj.transform_point(Vec3::new(0.0, 0.0, -10.0));
        let far_clip = proj.transform_point(Vec3::new(0.0, 0.0, -1000.0));
        assert!((near_clip[2] / near_clip[3] - 0.0).abs() < 1e-5);
        assert!((far_clip[2] / far_clip[3] - 1.0).abs() < 1e-5);
    }

    #[test]
    fn color_parsing_and_oklab_roundtrip() {
        assert_eq!(Color::from_css("#fff"), Color::WHITE);
        assert_eq!(Color::from_css("#0000"), Color::TRANSPARENT);
        assert_eq!(Color::from_css("#ff8800").to_hex(), "#ff8800");
        assert_eq!(Color::from_css("rgb(255, 136, 0)").to_rgba8(), [255, 136, 0, 255]);
        assert_eq!(
            Color::from_css("rgba(10, 20, 30, 0.5)").to_rgba8(),
            [10, 20, 30, 128]
        );
        assert_eq!(
            Color::from_css("rgb(255 0 128 / 50%)").to_rgba8(),
            [255, 0, 128, 128]
        );

        let src = Color::from_hex("#3b82f6");
        let [l, a, b, alpha] = src.to_oklab();
        let back = Color::from_oklab(l, a, b, alpha);
        assert!((src.r - back.r).abs() < 1e-4);
        assert!((src.g - back.g).abs() < 1e-4);
        assert!((src.b - back.b).abs() < 1e-4);

        // Midpoint between pure blue and yellow in OKLab keeps higher lightness than muddy RGB gray.
        let mid = Color::lerp_oklab(Color::from_hex("#0000ff"), Color::from_hex("#ffff00"), 0.5);
        assert!(mid.to_oklab()[0] > 0.6);
    }

    #[test]
    fn spring_frame_rate_independence_and_regimes() {
        let regimes = [
            SpringConfig::BOUNCY,
            SpringConfig::DEFAULT,
            SpringConfig::new(100.0, 20.0, 1.0), // critically damped
            SpringConfig::new(100.0, 35.0, 1.0), // overdamped
        ];
        for cfg in regimes {
            // 1 step of 1/60s matches 2 steps of 1/120s.
            let (p1, v1) = step_spring_scalar(0.0, 0.0, 100.0, 1.0 / 60.0, cfg);
            let (pm, vm) = step_spring_scalar(0.0, 0.0, 100.0, 1.0 / 120.0, cfg);
            let (p2, v2) = step_spring_scalar(pm, vm, 100.0, 1.0 / 120.0, cfg);
            assert!(approx(p1, p2, 1e-9), "pos mismatch for {cfg:?}: {p1} vs {p2}");
            assert!(approx(v1, v2, 1e-9), "vel mismatch for {cfg:?}: {v1} vs {v2}");

            assert_eq!(solve_spring(0.0, cfg), 0.0);
            let dur = estimate_spring_duration(cfg);
            assert!((0.15..=4.0).contains(&dur));
            assert!((solve_spring(dur, cfg) - 1.0).abs() < 0.05);
        }
    }

    #[test]
    fn easing_bezier_and_interpolate() {
        assert_eq!(apply_easing(0.0, Ease::OutCubic, None), 0.0);
        assert_eq!(apply_easing(1.0, Ease::OutCubic, None), 1.0);
        assert!(approx(apply_easing(0.5, Ease::InOutSine, None), 0.5, 1e-12));
        assert!(approx(solve_cubic_bezier(0.5, 0.0, 0.0, 1.0, 1.0), 0.5, 1e-4));
        assert!(approx(
            interpolate(5.0, (0.0, 10.0), (100.0, 200.0), Ease::Linear),
            150.0,
            1e-12
        ));
    }

    #[test]
    fn mulberry32_and_fnv1a_determinism() {
        let mut a = Mulberry32::new(42);
        let mut b = Mulberry32::new(42);
        for _ in 0..8 {
            let va = a.next_f64();
            let vb = b.next_f64();
            assert_eq!(va, vb);
            assert!((0.0..1.0).contains(&va));
        }
        assert_eq!(fnv1a32(b""), 0x811c_9dc5);
        assert_eq!(fnv1a32_hex(""), "811c9dc5");
        assert_eq!(fnv1a64(b""), 0xcbf2_9ce4_8422_2325);
    }

    #[test]
    fn polyline_and_quadratic_arc() {
        let pts = [(0.0, 0.0), (100.0, 0.0), (100.0, 100.0)];
        let mid = sample_polyline(&pts, 0.5);
        assert!(approx(mid.total_length, 200.0, 1e-9));
        assert!(approx(mid.x, 100.0, 1e-9));
        assert!(approx(mid.y, 0.0, 1e-9));

        let end = quadratic_arc_point(0.0, 0.0, 100.0, 50.0, 1.0, 0.08);
        assert!(approx(end.0, 100.0, 1e-9));
        assert!(approx(end.1, 50.0, 1e-9));
    }
}
