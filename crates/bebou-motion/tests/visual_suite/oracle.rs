//! Mathematical visual oracle primitives, ROI samplers, spectral/gradient analyzers,
//! and automatic diagnostic PNG failure dumps for `bebou-motion` visual tests.

#![allow(dead_code)]

use std::path::PathBuf;

use bebou_motion::canvas::Canvas2D;
use bebou_motion::math::Color;
use image::RgbaImage;

#[inline]
pub fn px_luma(px: [u8; 4]) -> f32 {
    (0.2126 * px[0] as f32 + 0.7152 * px[1] as f32 + 0.0722 * px[2] as f32) / 255.0
}

#[inline]
pub fn px_chroma(px: [u8; 4]) -> f32 {
    let hi = px[0].max(px[1]).max(px[2]) as f32;
    let lo = px[0].min(px[1]).min(px[2]) as f32;
    (hi - lo) / 255.0
}

#[derive(Clone, Copy, Debug)]
pub enum EdgeSide {
    Top,
    Bottom,
    Left,
    Right,
}

#[derive(Clone, Debug)]
pub enum Roi {
    Full,
    Rect {
        x: u32,
        y: u32,
        w: u32,
        h: u32,
    },
    RoundedRect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
    },
    Ring {
        cx: f32,
        cy: f32,
        r_in: f32,
        r_out: f32,
    },
    /// Annular band strictly outside a rounded rectangle (`dist ∈ [pad_in, pad_out]`).
    RoundedRectRing {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        pad_in: f32,
        pad_out: f32,
    },
    BorderPerimeter {
        x: u32,
        y: u32,
        w: u32,
        h: u32,
        thickness: u32,
    },
    /// The 4 exterior corner regions outside a rounded rectangle of radius `r` inside `(x,y,w,h)`.
    CornerTriangles {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        margin: f32,
    },
    EdgeStrip {
        side: EdgeSide,
        thickness: u32,
    },
}

#[inline]
fn sd_rounded_box(px: f32, py: f32, x: f32, y: f32, w: f32, h: f32, r: f32) -> f32 {
    let cx = x + w * 0.5;
    let cy = y + h * 0.5;
    let hw = w * 0.5;
    let hh = h * 0.5;
    let rr = r.clamp(0.0, hw.min(hh));
    let qx = (px - cx).abs() - (hw - rr);
    let qy = (py - cy).abs() - (hh - rr);
    let ox = qx.max(0.0);
    let oy = qy.max(0.0);
    (ox * ox + oy * oy).sqrt() + qx.max(qy).min(0.0) - rr
}

impl Roi {
    pub fn for_each_pixel(&self, w: u32, h: u32, mut f: impl FnMut(u32, u32)) {
        match *self {
            Roi::Full => {
                for y in 0..h {
                    for x in 0..w {
                        f(x, y);
                    }
                }
            }
            Roi::Rect {
                x,
                y,
                w: rw,
                h: rh,
            } => {
                let x0 = x.min(w);
                let y0 = y.min(h);
                let x1 = x.saturating_add(rw).min(w);
                let y1 = y.saturating_add(rh).min(h);
                for py in y0..y1 {
                    for px in x0..x1 {
                        f(px, py);
                    }
                }
            }
            Roi::RoundedRect {
                x,
                y,
                w: rw,
                h: rh,
                r,
            } => {
                let x0 = (x.floor().max(0.0) as u32).min(w);
                let y0 = (y.floor().max(0.0) as u32).min(h);
                let x1 = ((x + rw).ceil().max(0.0) as u32).min(w);
                let y1 = ((y + rh).ceil().max(0.0) as u32).min(h);
                for py in y0..y1 {
                    for px in x0..x1 {
                        if sd_rounded_box(px as f32 + 0.5, py as f32 + 0.5, x, y, rw, rh, r) <= 0.0
                        {
                            f(px, py);
                        }
                    }
                }
            }
            Roi::Ring {
                cx,
                cy,
                r_in,
                r_out,
            } => {
                let x0 = ((cx - r_out).floor().max(0.0) as u32).min(w);
                let y0 = ((cy - r_out).floor().max(0.0) as u32).min(h);
                let x1 = ((cx + r_out).ceil().max(0.0) as u32).min(w);
                let y1 = ((cy + r_out).ceil().max(0.0) as u32).min(h);
                let r_in2 = r_in * r_in;
                let r_out2 = r_out * r_out;
                for py in y0..y1 {
                    let dy = py as f32 + 0.5 - cy;
                    for px in x0..x1 {
                        let dx = px as f32 + 0.5 - cx;
                        let d2 = dx * dx + dy * dy;
                        if d2 >= r_in2 && d2 <= r_out2 {
                            f(px, py);
                        }
                    }
                }
            }
            Roi::RoundedRectRing {
                x,
                y,
                w: rw,
                h: rh,
                r,
                pad_in,
                pad_out,
            } => {
                let x0 = ((x - pad_out).floor().max(0.0) as u32).min(w);
                let y0 = ((y - pad_out).floor().max(0.0) as u32).min(h);
                let x1 = ((x + rw + pad_out).ceil().max(0.0) as u32).min(w);
                let y1 = ((y + rh + pad_out).ceil().max(0.0) as u32).min(h);
                for py in y0..y1 {
                    for px in x0..x1 {
                        let d = sd_rounded_box(px as f32 + 0.5, py as f32 + 0.5, x, y, rw, rh, r);
                        if d >= pad_in && d <= pad_out {
                            f(px, py);
                        }
                    }
                }
            }
            Roi::BorderPerimeter {
                x,
                y,
                w: rw,
                h: rh,
                thickness,
            } => {
                let x0 = x.min(w);
                let y0 = y.min(h);
                let x1 = x.saturating_add(rw).min(w);
                let y1 = y.saturating_add(rh).min(h);
                let t = thickness;
                for py in y0..y1 {
                    let on_y = py < y0.saturating_add(t) || py >= y1.saturating_sub(t);
                    for px in x0..x1 {
                        let on_x = px < x0.saturating_add(t) || px >= x1.saturating_sub(t);
                        if on_x || on_y {
                            f(px, py);
                        }
                    }
                }
            }
            Roi::CornerTriangles {
                x,
                y,
                w: rw,
                h: rh,
                r,
                margin,
            } => {
                let x0 = (x.floor().max(0.0) as u32).min(w);
                let y0 = (y.floor().max(0.0) as u32).min(h);
                let x1 = ((x + rw).ceil().max(0.0) as u32).min(w);
                let y1 = ((y + rh).ceil().max(0.0) as u32).min(h);
                for py in y0..y1 {
                    for px in x0..x1 {
                        let fx = px as f32 + 0.5;
                        let fy = py as f32 + 0.5;
                        let d = sd_rounded_box(fx, fy, x, y, rw, rh, r);
                        if d > margin {
                            f(px, py);
                        }
                    }
                }
            }
            Roi::EdgeStrip { side, thickness } => {
                let t = thickness.min(w).min(h);
                match side {
                    EdgeSide::Top => {
                        for y in 0..t {
                            for x in 0..w {
                                f(x, y);
                            }
                        }
                    }
                    EdgeSide::Bottom => {
                        for y in h.saturating_sub(t)..h {
                            for x in 0..w {
                                f(x, y);
                            }
                        }
                    }
                    EdgeSide::Left => {
                        for y in 0..h {
                            for x in 0..t {
                                f(x, y);
                            }
                        }
                    }
                    EdgeSide::Right => {
                        for y in 0..h {
                            for x in w.saturating_sub(t)..w {
                                f(x, y);
                            }
                        }
                    }
                }
            }
        }
    }
}

#[derive(Clone, Debug)]
pub struct RoiStats {
    pub count: usize,
    pub mean_rgba: [f32; 4], // 0..255
    pub max_rgba: [u8; 4],
    pub min_luma: f32, // 0..1
    pub max_luma: f32, // 0..1
    pub mean_luma: f32,
    pub std_luma: f32,
    pub mean_chroma: f32,
    pub nonzero_alpha_frac: f32,
}

#[derive(Clone, Debug)]
pub struct DiffStats {
    pub count: usize,
    pub mean_abs_luma: f32,          // 0..1
    pub max_abs_luma: f32,           // 0..1
    pub p99_abs_luma: f32,           // 0..1
    pub mean_abs_rgb: f32,           // 0..255
    pub max_abs_rgb: u8,             // 0..255
    pub signed_mean_luma_delta: f32, // mean(b - a), 0..1
    pub max_brightening: f32,        // max(b - a), 0..1
    pub max_darkening: f32,          // max(a - b), 0..1
    pub changed_frac: f32,           // fraction with max rgb diff > 3
}

#[derive(Clone, Debug)]
pub struct RegionGeometry {
    pub area_px: usize,
    pub cx: f32,
    pub cy: f32,
    pub min_x: u32,
    pub min_y: u32,
    pub max_x: u32,
    pub max_y: u32,
}

impl RegionGeometry {
    pub fn width(&self) -> u32 {
        self.max_x - self.min_x + 1
    }
    pub fn height(&self) -> u32 {
        self.max_y - self.min_y + 1
    }
}

#[derive(Clone, Debug)]
pub struct RadialProfile {
    pub max_step: f32,
    pub max_step_radius: f32,
    pub monotonic_increases: usize,
    pub monotonic_decreases: usize,
}

#[derive(Clone)]
pub struct ImageBuf {
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

impl ImageBuf {
    pub fn from_gpu(w: u32, h: u32, rgba: Vec<u8>) -> Self {
        assert_eq!(
            rgba.len(),
            (w as usize) * (h as usize) * 4,
            "ImageBuf size mismatch"
        );
        Self { w, h, rgba }
    }

    pub fn from_canvas(canvas: &Canvas2D) -> Self {
        Self {
            w: canvas.pixel_width(),
            h: canvas.pixel_height(),
            rgba: canvas.as_straight_rgba(),
        }
    }

    #[inline]
    pub fn px(&self, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * self.w + x) * 4) as usize;
        [
            self.rgba[i],
            self.rgba[i + 1],
            self.rgba[i + 2],
            self.rgba[i + 3],
        ]
    }

    #[inline]
    pub fn luma_at(&self, x: u32, y: u32) -> f32 {
        px_luma(self.px(x, y))
    }

    pub fn stats(&self, roi: &Roi) -> RoiStats {
        let mut count = 0usize;
        let mut sum = [0.0f64; 4];
        let mut max_rgba = [0u8; 4];
        let mut min_l = f32::INFINITY;
        let mut max_l = f32::NEG_INFINITY;
        let mut sum_l = 0.0f64;
        let mut sum_l2 = 0.0f64;
        let mut sum_c = 0.0f64;
        let mut nz_a = 0usize;

        roi.for_each_pixel(self.w, self.h, |x, y| {
            let p = self.px(x, y);
            count += 1;
            for k in 0..4 {
                sum[k] += p[k] as f64;
                if p[k] > max_rgba[k] {
                    max_rgba[k] = p[k];
                }
            }
            let l = px_luma(p);
            min_l = min_l.min(l);
            max_l = max_l.max(l);
            sum_l += l as f64;
            sum_l2 += (l as f64) * (l as f64);
            sum_c += px_chroma(p) as f64;
            if p[3] > 2 {
                nz_a += 1;
            }
        });

        let inv = if count > 0 { 1.0 / count as f64 } else { 0.0 };
        let mean_l = (sum_l * inv) as f32;
        let var_l = (sum_l2 * inv - (mean_l as f64) * (mean_l as f64)).max(0.0);
        RoiStats {
            count,
            mean_rgba: [
                (sum[0] * inv) as f32,
                (sum[1] * inv) as f32,
                (sum[2] * inv) as f32,
                (sum[3] * inv) as f32,
            ],
            max_rgba,
            min_luma: if count > 0 { min_l } else { 0.0 },
            max_luma: if count > 0 { max_l } else { 0.0 },
            mean_luma: mean_l,
            std_luma: var_l.sqrt() as f32,
            mean_chroma: (sum_c * inv) as f32,
            nonzero_alpha_frac: (nz_a as f64 * inv) as f32,
        }
    }

    pub fn diff(&self, other: &ImageBuf, roi: &Roi) -> DiffStats {
        assert_eq!((self.w, self.h), (other.w, other.h), "diff dim mismatch");
        let mut count = 0usize;
        let mut abs_lumas = Vec::new();
        let mut sum_abs_l = 0.0f64;
        let mut max_abs_l = 0.0f32;
        let mut sum_abs_rgb = 0.0f64;
        let mut max_abs_rgb = 0u8;
        let mut sum_signed_l = 0.0f64;
        let mut max_bright = 0.0f32;
        let mut max_dark = 0.0f32;
        let mut changed = 0usize;

        roi.for_each_pixel(self.w, self.h, |x, y| {
            let a = self.px(x, y);
            let b = other.px(x, y);
            count += 1;
            let la = px_luma(a);
            let lb = px_luma(b);
            let dl = lb - la;
            let adl = dl.abs();
            abs_lumas.push(adl);
            sum_abs_l += adl as f64;
            max_abs_l = max_abs_l.max(adl);
            sum_signed_l += dl as f64;
            if dl > max_bright {
                max_bright = dl;
            }
            if -dl > max_dark {
                max_dark = -dl;
            }
            let dr = a[0].abs_diff(b[0]);
            let dg = a[1].abs_diff(b[1]);
            let db = a[2].abs_diff(b[2]);
            let m = dr.max(dg).max(db);
            sum_abs_rgb += (dr as f64 + dg as f64 + db as f64) / 3.0;
            if m > max_abs_rgb {
                max_abs_rgb = m;
            }
            if m > 3 {
                changed += 1;
            }
        });

        abs_lumas.sort_by(|x, y| x.total_cmp(y));
        let p99 = if abs_lumas.is_empty() {
            0.0
        } else {
            abs_lumas[((abs_lumas.len() - 1) * 99) / 100]
        };
        let inv = if count > 0 { 1.0 / count as f64 } else { 0.0 };
        DiffStats {
            count,
            mean_abs_luma: (sum_abs_l * inv) as f32,
            max_abs_luma: max_abs_l,
            p99_abs_luma: p99,
            mean_abs_rgb: (sum_abs_rgb * inv) as f32,
            max_abs_rgb,
            signed_mean_luma_delta: (sum_signed_l * inv) as f32,
            max_brightening: max_bright,
            max_darkening: max_dark,
            changed_frac: (changed as f64 * inv) as f32,
        }
    }

    /// Maximum alpha along the outermost `thickness` perimeter ring of the entire image.
    pub fn perimeter_max_alpha(&self, thickness: u32) -> u8 {
        let roi = Roi::BorderPerimeter {
            x: 0,
            y: 0,
            w: self.w,
            h: self.h,
            thickness,
        };
        self.stats(&roi).max_rgba[3]
    }

    /// Measures high-frequency L1 gradient energy `mean(|dI/dx| + |dI/dy|)` inside `roi` (0..2).
    pub fn hf_gradient_energy(&self, roi: &Roi) -> f32 {
        let mut sum = 0.0f64;
        let mut n = 0usize;
        roi.for_each_pixel(self.w, self.h, |x, y| {
            if x + 1 < self.w && y + 1 < self.h {
                let c = self.luma_at(x, y);
                let gx = (self.luma_at(x + 1, y) - c).abs();
                let gy = (self.luma_at(x, y + 1) - c).abs();
                sum += (gx + gy) as f64;
                n += 1;
            }
        });
        if n > 0 { (sum / n as f64) as f32 } else { 0.0 }
    }

    /// Measures high-frequency L2 gradient energy `mean((dI/dx)^2 + (dI/dy)^2)` inside `roi`.
    /// Unlike L1 total variation (which is conserved across non-overlapping blurred step edges),
    /// L2 gradient energy decreases strictly monotonically under any low-pass / bokeh blur kernel.
    pub fn hf_l2_gradient_energy(&self, roi: &Roi) -> f32 {
        let mut sum = 0.0f64;
        let mut n = 0usize;
        roi.for_each_pixel(self.w, self.h, |x, y| {
            if x + 1 < self.w && y + 1 < self.h {
                let c = self.luma_at(x, y);
                let gx = self.luma_at(x + 1, y) - c;
                let gy = self.luma_at(x, y + 1) - c;
                sum += (gx * gx + gy * gy) as f64;
                n += 1;
            }
        });
        if n > 0 { (sum / n as f64) as f32 } else { 0.0 }
    }

    /// Ratio `mean(|dI/dx|) / mean(|dI/dy|)` — > 1.3 for vertical striations (Aluminium),
    /// < 0.8 for horizontal horizon bands (Chrome).
    pub fn directional_gradient_ratio(&self, roi: &Roi) -> f32 {
        let mut sx = 0.0f64;
        let mut sy = 0.0f64;
        roi.for_each_pixel(self.w, self.h, |x, y| {
            if x + 1 < self.w && y + 1 < self.h {
                let c = self.luma_at(x, y);
                sx += (self.luma_at(x + 1, y) - c).abs() as f64;
                sy += (self.luma_at(x, y + 1) - c).abs() as f64;
            }
        });
        (sx / sy.max(1e-6)) as f32
    }

    /// Samples radially outward from `(cx, cy)` across `angles` directions, returning worst adjacent
    /// 1px luma jump and monotonicity counts (catches binary CoC/alpha halo steps).
    pub fn radial_luma_profile(
        &self,
        cx: f32,
        cy: f32,
        r_min: u32,
        r_max: u32,
        angles: usize,
    ) -> RadialProfile {
        let mut max_step = 0.0f32;
        let mut max_step_r = r_min as f32;
        let mut inc = 0usize;
        let mut dec = 0usize;
        let mut prev_avg: Option<f32> = None;

        for r in r_min..=r_max {
            let mut sum = 0.0f64;
            let mut n = 0usize;
            for a in 0..angles.max(1) {
                let theta = (a as f32) * std::f32::consts::TAU / (angles.max(1) as f32);
                let fx = cx + (r as f32) * theta.cos();
                let fy = cy + (r as f32) * theta.sin();
                if fx >= 0.0 && fy >= 0.0 && (fx as u32) < self.w && (fy as u32) < self.h {
                    sum += self.luma_at(fx as u32, fy as u32) as f64;
                    n += 1;
                }
            }
            if n == 0 {
                continue;
            }
            let avg = (sum / n as f64) as f32;
            if let Some(p) = prev_avg {
                let step = (avg - p).abs();
                if step > max_step {
                    max_step = step;
                    max_step_r = r as f32;
                }
                if avg > p + 0.004 {
                    inc += 1;
                } else if avg + 0.004 < p {
                    dec += 1;
                }
            }
            prev_avg = Some(avg);
        }

        RadialProfile {
            max_step,
            max_step_radius: max_step_r,
            monotonic_increases: inc,
            monotonic_decreases: dec,
        }
    }

    pub fn centroid_and_bbox(&self, pred: impl Fn([u8; 4]) -> bool) -> Option<RegionGeometry> {
        let mut area = 0usize;
        let mut sx = 0.0f64;
        let mut sy = 0.0f64;
        let mut min_x = u32::MAX;
        let mut min_y = u32::MAX;
        let mut max_x = 0u32;
        let mut max_y = 0u32;

        for y in 0..self.h {
            for x in 0..self.w {
                if pred(self.px(x, y)) {
                    area += 1;
                    sx += x as f64 + 0.5;
                    sy += y as f64 + 0.5;
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
            }
        }
        if area == 0 {
            return None;
        }
        Some(RegionGeometry {
            area_px: area,
            cx: (sx / area as f64) as f32,
            cy: (sy / area as f64) as f32,
            min_x,
            min_y,
            max_x,
            max_y,
        })
    }

    /// Maximum Euclidean RGB distance (0..255 scale per channel) from any pixel in `roi`
    /// to its closest color in `palette`.
    pub fn max_palette_distance(&self, roi: &Roi, palette: &[Color]) -> f32 {
        let pal_rgb: Vec<[f32; 3]> = palette
            .iter()
            .map(|c| [c.r * 255.0, c.g * 255.0, c.b * 255.0])
            .collect();
        let mut worst = 0.0f32;
        roi.for_each_pixel(self.w, self.h, |x, y| {
            let p = self.px(x, y);
            let mut best = f32::INFINITY;
            for c in &pal_rgb {
                let dr = p[0] as f32 - c[0];
                let dg = p[1] as f32 - c[1];
                let db = p[2] as f32 - c[2];
                let d = (dr * dr + dg * dg + db * db).sqrt();
                if d < best {
                    best = d;
                }
            }
            if best > worst {
                worst = best;
            }
        });
        worst
    }

    /// Computes vertical edge centroid `y` (weighted by `|dR/dy|`) across columns `[x0..x1)`,
    /// used to measure optical refraction displacement through a `LiquidGlass3D` slab.
    pub fn vertical_red_edge_centroid(&self, x0: u32, x1: u32, y0: u32, y1: u32) -> f32 {
        let mut wy = 0.0f64;
        let mut wsum = 0.0f64;
        for y in y0.max(1)..y1.min(self.h - 1) {
            for x in x0..x1.min(self.w) {
                let r_up = self.px(x, y - 1)[0] as f64;
                let r_dn = self.px(x, y + 1)[0] as f64;
                let g = (r_dn - r_up).abs();
                if g > 12.0 {
                    wy += (y as f64) * g;
                    wsum += g;
                }
            }
        }
        if wsum > 0.0 { (wy / wsum) as f32 } else { (y0 + y1) as f32 * 0.5 }
    }
}

#[derive(Clone)]
pub struct FloatBuf {
    pub w: u32,
    pub h: u32,
    pub data: Vec<[f32; 4]>,
}

impl FloatBuf {
    pub fn new(w: u32, h: u32, data: Vec<[f32; 4]>) -> Self {
        assert_eq!(data.len(), (w as usize) * (h as usize));
        Self { w, h, data }
    }

    #[inline]
    pub fn px(&self, x: u32, y: u32) -> [f32; 4] {
        self.data[(y * self.w + x) as usize]
    }

    pub fn all_finite(&self) -> bool {
        self.data
            .iter()
            .all(|p| p[0].is_finite() && p[1].is_finite() && p[2].is_finite() && p[3].is_finite())
    }

    pub fn mean_channel(&self, roi: &Roi, ch: usize) -> f32 {
        let mut s = 0.0f64;
        let mut n = 0usize;
        roi.for_each_pixel(self.w, self.h, |x, y| {
            s += self.px(x, y)[ch] as f64;
            n += 1;
        });
        if n > 0 { (s / n as f64) as f32 } else { 0.0 }
    }

    pub fn max_abs_channel(&self, roi: &Roi, ch: usize) -> f32 {
        let mut m = 0.0f32;
        roi.for_each_pixel(self.w, self.h, |x, y| {
            m = m.max(self.px(x, y)[ch].abs());
        });
        m
    }
}

fn should_dump_failures() -> bool {
    if let Ok(v) = std::env::var("BEBOU_DUMP_VISUAL_FAILS") {
        return v != "0" && !v.eq_ignore_ascii_case("false");
    }
    std::env::var("CI").is_err()
}

/// Saves a diagnostic PNG (`Actual` or `Actual | Ref | 4x Amplified Diff`) into
/// `target/visual-test-failures/<name>.png` when a visual invariant fails.
pub fn dump_failure_png(
    test_name: &str,
    actual: &ImageBuf,
    reference: Option<&ImageBuf>,
) -> Option<PathBuf> {
    if !should_dump_failures() {
        return None;
    }
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/visual-test-failures");
    let _ = std::fs::create_dir_all(&dir);
    let safe: String = test_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
        .collect();
    let path = dir.join(format!("{safe}.png"));

    let out_img = if let Some(r) = reference
        && r.w == actual.w
        && r.h == actual.h
    {
        let mut buf = vec![0u8; (actual.w as usize * 3) * (actual.h as usize) * 4];
        let stride = actual.w as usize * 3;
        for y in 0..actual.h as usize {
            for x in 0..actual.w as usize {
                let a = actual.px(x as u32, y as u32);
                let b = r.px(x as u32, y as u32);
                let d = [
                    (a[0].abs_diff(b[0]) as u16 * 4).min(255) as u8,
                    (a[1].abs_diff(b[1]) as u16 * 4).min(255) as u8,
                    (a[2].abs_diff(b[2]) as u16 * 4).min(255) as u8,
                    255,
                ];
                let o0 = (y * stride + x) * 4;
                let o1 = (y * stride + actual.w as usize + x) * 4;
                let o2 = (y * stride + actual.w as usize * 2 + x) * 4;
                buf[o0..o0 + 4].copy_from_slice(&a);
                buf[o1..o1 + 4].copy_from_slice(&b);
                buf[o2..o2 + 4].copy_from_slice(&d);
            }
        }
        RgbaImage::from_raw(actual.w * 3, actual.h, buf)
    } else {
        RgbaImage::from_raw(actual.w, actual.h, actual.rgba.clone())
    };

    if let Some(img) = out_img
        && img.save(&path).is_ok()
    {
        return Some(path);
    }
    None
}

/// Asserts a visual invariant and automatically dumps a diagnostic PNG on failure.
pub fn assert_visual(
    test_name: &str,
    cond: bool,
    actual: &ImageBuf,
    reference: Option<&ImageBuf>,
    msg: impl std::fmt::Display,
) {
    if !cond {
        let dumped = dump_failure_png(test_name, actual, reference)
            .map(|p| format!(" (diagnostic PNG: {})", p.display()))
            .unwrap_or_default();
        panic!("[visual-fail:{test_name}] {msg}{dumped}");
    }
}
