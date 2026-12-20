//! 3D depth-stratified HDR luminous bokeh field (`Tidal`, `Orbital`, `Afterglow`).

use std::any::Any;
use std::f64::consts::PI;
use std::ops::Deref;

use crate::canvas::Canvas2D;
use crate::math::{Color, clamp, fnv1a64};
use crate::stage::{Group3D, IntoNode, Node3D, NodeContent};

/// Spatial arrangement preset for [`BokehField3D`].
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum BokehFieldLayout {
    Tidal,
    Orbital,
    Afterglow,
}

impl BokehFieldLayout {
    pub fn default_palette(self) -> Vec<Color> {
        let hexes: &[&str] = match self {
            Self::Tidal => &["#FBBF24", "#F59E0B", "#A855F7", "#38BDF8", "#22D3EE", "#FDE68A"],
            Self::Orbital => &["#38BDF8", "#0EA5E9", "#7DD3FC", "#FB923C", "#F97316", "#FEF08A"],
            Self::Afterglow => &["#FDE68A", "#FBBF24", "#38BDF8", "#93C5FD", "#FB923C"],
        };
        hexes.iter().map(|h| Color::from_hex(h)).collect()
    }
}

#[inline]
fn seeded_rand(seed: f64) -> f64 {
    let x = (seed * 91.3458 + 17.13).sin() * 47453.5453;
    x - x.floor()
}

/// Construction options for [`BokehField3D`].
#[derive(Clone, Debug)]
pub struct BokehField3DOptions {
    pub id: String,
    pub layout: BokehFieldLayout,
    pub slices: usize,
    pub points_per_slice: usize,
    pub z_min: f64,
    pub z_max: f64,
    pub width: f64,
    pub height: f64,
    pub colors: Option<Vec<Color>>,
    pub emissive: f64,
    pub speed: f64,
    pub seed: i32,
}

impl Default for BokehField3DOptions {
    fn default() -> Self {
        Self {
            id: "bokeh-field".to_string(),
            layout: BokehFieldLayout::Tidal,
            slices: 9,
            points_per_slice: 18,
            z_min: -540.0,
            z_max: 340.0,
            width: 2200.0,
            height: 1240.0,
            colors: None,
            emissive: 4.2,
            speed: 1.0,
            seed: 7,
        }
    }
}

struct BokehDepthSliceContent {
    slice_index: usize,
    total_slices: usize,
    layout: BokehFieldLayout,
    count: usize,
    colors: Vec<Color>,
    speed: f64,
    seed: i32,
}

impl BokehDepthSliceContent {
    fn bokeh_params(
        &self,
        i: usize,
        w: f64,
        h: f64,
        depth_frac: f64,
        time: f64,
        num_colors: usize,
    ) -> (f64, f64, f64, Color, Option<(f64, f64)>) {
        let id = (self.seed * 1000) as f64 + (self.slice_index * 97) as f64 + (i * 13) as f64;
        let r1 = seeded_rand(id + 1.0);
        let r2 = seeded_rand(id + 2.0);
        let r3 = seeded_rand(id + 3.0);

        match self.layout {
            BokehFieldLayout::Tidal => {
                let u = (i as f64 + r1 * 0.7) / self.count as f64;
                let strand = if i % 2 == 0 { 1.0 } else { -1.0 };
                let wave_phase = u * PI * 2.4 - time * 0.85 + depth_frac * 2.2;
                let px = (0.06 + u * 0.88) * w;
                let amp = h * (0.20 + 0.08 * (depth_frac * PI).sin());
                let py = h * 0.5
                    + strand * wave_phase.sin() * amp
                    + (r2 - 0.5) * h * 0.14
                    + (wave_phase * 0.7 + depth_frac * 3.1).cos() * h * 0.06;
                let radius = 4.0 + r3 * 5.5;
                let c_idx = if strand > 0.0 {
                    i % num_colors.min(3)
                } else {
                    (3 + (i % num_colors.saturating_sub(3).max(1))) % num_colors
                };
                (px, py, radius, self.colors[c_idx], None)
            }
            BokehFieldLayout::Orbital => {
                let px = (0.06 + r1 * 0.88) * w;
                let py = (0.08 + r2 * 0.84) * h + (time * 0.55 + r1 * 6.28).sin() * 18.0;
                let radius = 5.0 + r3 * 6.0;
                let is_front = depth_frac > 0.62;
                let c_idx = if is_front {
                    (3 + (i % 3)).min(num_colors - 1)
                } else {
                    i % num_colors.min(3)
                };
                (px, py, radius, self.colors[c_idx], None)
            }
            BokehFieldLayout::Afterglow => {
                let px = (0.04 + r1 * 0.92) * w + (time * 0.7 + r2 * 6.28).sin() * 14.0;
                let py = h * (0.28 + r2 * 0.64) + (time * 0.45 + r1 * 5.0).cos() * 16.0;
                let radius = 3.5 + r3 * 5.0;
                let c_idx = (r1 * num_colors as f64).floor() as usize % num_colors;
                let stem_end = (px - 18.0 - r3 * 16.0, py + 185.0);
                (px, py, radius, self.colors[c_idx], Some(stem_end))
            }
        }
    }
}

#[inline]
fn blend_straight_over(buf: &mut [u8], idx: usize, sr: f32, sg: f32, sb: f32, sa: f32) {
    if sa <= 0.0 {
        return;
    }
    let da = buf[idx + 3];
    if da == 0 {
        buf[idx] = (sr * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
        buf[idx + 1] = (sg * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
        buf[idx + 2] = (sb * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
        buf[idx + 3] = (sa * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
        return;
    }
    let da_f = da as f32 * (1.0 / 255.0);
    let inv_sa = 1.0 - sa;
    let out_a = sa + da_f * inv_sa;
    if out_a <= 0.0 {
        return;
    }
    let inv_out = 255.0 / out_a;
    let dst_w = da_f * inv_sa * (1.0 / 255.0);
    buf[idx] = ((sr * sa + buf[idx] as f32 * dst_w) * inv_out + 0.5).clamp(0.0, 255.0) as u8;
    buf[idx + 1] =
        ((sg * sa + buf[idx + 1] as f32 * dst_w) * inv_out + 0.5).clamp(0.0, 255.0) as u8;
    buf[idx + 2] =
        ((sb * sa + buf[idx + 2] as f32 * dst_w) * inv_out + 0.5).clamp(0.0, 255.0) as u8;
    buf[idx + 3] = (out_a * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
}

impl NodeContent for BokehDepthSliceContent {
    fn kind_name(&self) -> &'static str {
        "bokehDepthSlice"
    }

    fn dirty_hash(&self, _node: &Node3D, t: f64, _use_live: bool) -> Option<u64> {
        let tick = (t * 60.0).round() as i64;
        let sig = format!(
            "bokehSlice:{}:{}:{}:{tick}",
            self.seed, self.slice_index, self.layout as u8
        );
        Some(fnv1a64(sig.as_bytes()))
    }

    fn direct_rgba(&self, node: &Node3D, t: f64, _use_live: bool) -> Option<(u32, u32, Vec<u8>)> {
        let w = node.width.at(t).max(1.0);
        let h = node.height.at(t).max(1.0);
        let tex_w = ((w * 0.5).round() as u32).max(2);
        let tex_h = ((h * 0.5).round() as u32).max(2);
        let mut buf = vec![0_u8; (tex_w as usize) * (tex_h as usize) * 4];

        let num_colors = self.colors.len();
        if num_colors == 0 {
            return Some((tex_w, tex_h, buf));
        }

        let depth_frac = if self.total_slices <= 1 {
            0.5
        } else {
            self.slice_index as f64 / (self.total_slices - 1) as f64
        };
        let time = t * self.speed;
        let sx = tex_w as f64 / w;
        let sy = tex_h as f64 / h;
        let r_scale = 0.5 * (sx + sy);
        let max_x = tex_w as i32 - 1;
        let max_y = tex_h as i32 - 1;
        let stride = tex_w as usize;

        for i in 0..self.count {
            let (px, py, radius, color, stem_end) =
                self.bokeh_params(i, w, h, depth_frac, time, num_colors);
            let sr = color.r.clamp(0.0, 1.0);
            let sg = color.g.clamp(0.0, 1.0);
            let sb = color.b.clamp(0.0, 1.0);
            let base_a = color.a.clamp(0.0, 1.0);
            if base_a <= 0.0 {
                continue;
            }

            let cx = px * sx;
            let cy = py * sy;

            if let Some((ex, ey)) = stem_end {
                let x1 = ex * sx;
                let y1 = ey * sy;
                let dy = y1 - cy;
                let inv_dy = if dy.abs() > 1e-6 { 1.0 / dy } else { 0.0 };
                let iy0 = (cy.min(y1).floor() as i32).clamp(0, max_y);
                let iy1 = (cy.max(y1).ceil() as i32).clamp(0, max_y);
                let stem_a = 0.24 * base_a;
                for iy in iy0..=iy1 {
                    let frac = ((iy as f64 + 0.5 - cy) * inv_dy).clamp(0.0, 1.0);
                    let lx = cx + (x1 - cx) * frac;
                    let lx_i = lx.round() as i32;
                    let ix0 = (lx_i - 1).clamp(0, max_x);
                    let ix1 = (lx_i + 1).clamp(0, max_x);
                    let row = iy as usize * stride;
                    for ix in ix0..=ix1 {
                        let d = (ix as f64 + 0.5 - lx).abs();
                        let cov = (0.85 - d).clamp(0.0, 1.0) as f32;
                        if cov > 0.0 {
                            let idx = (row + ix as usize) * 4;
                            blend_straight_over(&mut buf, idx, sr, sg, sb, stem_a * cov);
                        }
                    }
                }
            }

            let r = (radius * r_scale).max(0.5);
            let pad = r + 2.0;
            let ix0 = ((cx - pad).floor() as i32).clamp(0, max_x);
            let ix1 = ((cx + pad).ceil() as i32).clamp(0, max_x);
            let iy0 = ((cy - pad).floor() as i32).clamp(0, max_y);
            let iy1 = ((cy + pad).ceil() as i32).clamp(0, max_y);
            let outer_r = r + 0.5;
            for iy in iy0..=iy1 {
                let dy = iy as f64 + 0.5 - cy;
                let dy2 = dy * dy;
                let row = iy as usize * stride;
                for ix in ix0..=ix1 {
                    let dx = ix as f64 + 0.5 - cx;
                    let dist = (dx * dx + dy2).sqrt();
                    let cov = (outer_r - dist).clamp(0.0, 1.0) as f32;
                    if cov > 0.0 {
                        let idx = (row + ix as usize) * 4;
                        blend_straight_over(&mut buf, idx, sr, sg, sb, base_a * cov);
                    }
                }
            }
        }

        Some((tex_w, tex_h, buf))
    }

    fn render_surface(&self, _node: &Node3D, canvas: &mut Canvas2D, t: f64, _use_live: bool) {
        canvas.clear(Color::TRANSPARENT);
        let w = canvas.width() as f64;
        let h = canvas.height() as f64;
        let depth_frac = if self.total_slices <= 1 {
            0.5
        } else {
            self.slice_index as f64 / (self.total_slices - 1) as f64
        };
        let time = t * self.speed;
        let num_colors = self.colors.len();
        if num_colors == 0 {
            return;
        }

        for i in 0..self.count {
            let (px, py, radius, color, stem_end) =
                self.bokeh_params(i, w, h, depth_frac, time, num_colors);

            if let Some((ex, ey)) = stem_end {
                // Delicate glowing stem descending from each light tip
                canvas.save();
                canvas.set_alpha(0.24);
                canvas.draw_line(px as f32, py as f32, ex as f32, ey as f32, 1.4, color);
                canvas.restore();
            }

            canvas.fill_circle(px as f32, py as f32, radius as f32, color);
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// 3D depth-stratified HDR luminous bokeh field group handle.
#[derive(Clone)]
pub struct BokehField3D {
    group: Group3D,
    pub layout: BokehFieldLayout,
    pub slices: Vec<Node3D>,
}

impl Deref for BokehField3D {
    type Target = Node3D;
    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.group
    }
}

impl IntoNode for BokehField3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.group
    }
}

impl IntoNode for &BokehField3D {
    #[inline]
    fn into_node(self) -> Node3D {
        self.group.clone()
    }
}

impl BokehField3D {
    pub fn new(opts: BokehField3DOptions) -> Self {
        let layout = opts.layout;
        let slice_count = clamp(opts.slices as f64, 4.0, 14.0).round() as usize;
        let points_per_slice = clamp(opts.points_per_slice as f64, 4.0, 48.0).round() as usize;
        let colors = match opts.colors {
            Some(c) if !c.is_empty() => c,
            _ => layout.default_palette(),
        };

        let group = Node3D::group().id(opts.id.clone());
        let mut slices = Vec::with_capacity(slice_count);

        for i in 0..slice_count {
            let frac = if slice_count <= 1 {
                0.5
            } else {
                i as f64 / (slice_count - 1) as f64
            };
            let z = opts.z_min + frac * (opts.z_max - opts.z_min);
            let render_order = if z < 0.0 { 1 } else { 35 };

            let content = BokehDepthSliceContent {
                slice_index: i,
                total_slices: slice_count,
                layout,
                count: points_per_slice,
                colors: colors.clone(),
                speed: opts.speed,
                seed: opts.seed,
            };

            let slice = Node3D::new(content)
                .id(format!("{}-slice-{i}", opts.id))
                .pos(0.0, 0.0, z)
                .size(opts.width, opts.height)
                .emissive(opts.emissive)
                .bloom_boost(0.45)
                .cast_shadow(false)
                .dpr(1.0)
                .render_order(render_order);

            group.add(&slice);
            slices.push(slice);
        }

        Self {
            group,
            layout,
            slices,
        }
    }

    pub fn tidal() -> Self {
        Self::new(BokehField3DOptions {
            layout: BokehFieldLayout::Tidal,
            ..Default::default()
        })
    }

    pub fn orbital() -> Self {
        Self::new(BokehField3DOptions {
            layout: BokehFieldLayout::Orbital,
            ..Default::default()
        })
    }

    pub fn afterglow() -> Self {
        Self::new(BokehField3DOptions {
            layout: BokehFieldLayout::Afterglow,
            ..Default::default()
        })
    }

    // --- Fluent builder methods ---

    pub fn pos(self, x: f64, y: f64, z: f64) -> Self {
        let _ = self.group.clone().pos(x, y, z);
        self
    }

    pub fn rot(self, rx: f64, ry: f64, rz: f64) -> Self {
        let _ = self.group.clone().rot(rx, ry, rz);
        self
    }

    pub fn size(self, w: f64, h: f64) -> Self {
        let _ = self.group.clone().size(w, h);
        self
    }

    pub fn hidden(self) -> Self {
        let _ = self.group.clone().hidden();
        self
    }

    pub fn opacity(self, v: f64) -> Self {
        let _ = self.group.clone().opacity(v);
        self
    }

    pub fn emissive(self, v: f64) -> Self {
        let _ = self.group.clone().emissive(v);
        self
    }

    pub fn bloom_boost(self, v: f64) -> Self {
        let _ = self.group.clone().bloom_boost(v);
        self
    }

    pub fn render_order(self, order: i32) -> Self {
        let _ = self.group.clone().render_order(order);
        self
    }

    pub fn oled(self, intensity: f32, pitch: f32) -> Self {
        let _ = self.group.clone().oled(intensity, pitch);
        self
    }

    pub fn cast_shadow(self, cast: bool) -> Self {
        let _ = self.group.clone().cast_shadow(cast);
        self
    }

    pub fn dpr(self, dpr: f32) -> Self {
        let _ = self.group.clone().dpr(dpr);
        self
    }

    pub fn id(self, id: impl Into<String>) -> Self {
        let _ = self.group.clone().id(id);
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_depth_stratified_slices_and_render_orders() {
        let field = BokehField3D::new(BokehField3DOptions {
            id: "bf".into(),
            layout: BokehFieldLayout::Tidal,
            slices: 9,
            points_per_slice: 18,
            z_min: -540.0,
            z_max: 340.0,
            ..Default::default()
        });
        assert_eq!(field.slices.len(), 9);
        assert_eq!(field.children().len(), 9);
        assert_eq!(field.slices[0].render_order_value(), 1); // z = -540 < 0
        assert_eq!(field.slices[8].render_order_value(), 35); // z = +340 >= 0
        assert!((field.slices[0].z.initial() - (-540.0)).abs() < 1e-6);
        assert!((field.slices[8].z.initial() - 340.0).abs() < 1e-6);

        // Verify clamped bounds
        let clamped = BokehField3D::new(BokehField3DOptions {
            slices: 20,
            ..Default::default()
        });
        assert_eq!(clamped.slices.len(), 14);

        // Verify 60 Hz quantized dirty hash and rendering for all 3 layouts
        for layout in [
            BokehFieldLayout::Tidal,
            BokehFieldLayout::Orbital,
            BokehFieldLayout::Afterglow,
        ] {
            let f = BokehField3D::new(BokehField3DOptions {
                layout,
                slices: 4,
                points_per_slice: 8,
                width: 400.0,
                height: 300.0,
                ..Default::default()
            });
            let s0 = &f.slices[0];
            let h1 = s0.content().dirty_hash(s0, 1.0, false);
            let h2 = s0.content().dirty_hash(s0, 1.0 + 1.0 / 60.0, false);
            assert_ne!(h1, h2);
            let mut c = Canvas2D::new(400.0, 300.0, 1.0);
            s0.content().render_surface(s0, &mut c, 0.5, false);

            let (dw, dh, bytes) = s0
                .content()
                .direct_rgba(s0, 0.5, false)
                .expect("bokeh slice implements direct_rgba");
            assert_eq!((dw, dh), (200, 150));
            assert_eq!(bytes.len(), (dw * dh * 4) as usize);
            assert!(bytes.chunks_exact(4).any(|px| px[3] > 200));
            if layout == BokehFieldLayout::Afterglow {
                assert!(bytes.chunks_exact(4).any(|px| px[3] > 10 && px[3] < 100));
            }
        }
    }
}
