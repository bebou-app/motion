//! Physical thin-lens camera bokeh math, curved-blade iris solver, multi-scale pyramid layout,
//! and 144-byte uniform packing matching the analytical bokeh WGSL passes.

use bytemuck::{Pod, Zeroable};

/// Byte size of [`BokehUniforms`] (`44` floats = `176` bytes, 16-byte aligned).
pub const BOKEH_UNIFORM_BYTES: usize = 176;

/// Square tile dimension (pixels) for the bokeh occupancy mask.
///
/// `20px` ensures a `3x3` tile neighborhood covers at least `20px` in every direction
/// from every pixel in the center tile, strictly enclosing `L0 (±5px)`, `L1 (±10px)`,
/// and `L2 (±20px)` gathers with exact alignment (`20 = 5 * 4 = 10 * 2`).
pub const BOKEH_TILE_SIZE: u32 = 20;

/// Physical camera aperture & bokeh parameters.
#[derive(Clone, Debug, PartialEq)]
pub struct CameraBokeh {
    /// Number of aperture iris blades: `0` = smooth circular, `3..=12` = polygonal iris.
    pub blades: u32,
    /// Iris blade curvature in `0.0..=1.0` (`0` = straight polygon edges, `1` = pure circle).
    pub blade_curvature: f32,
    /// Iris blade rotation in degrees.
    pub rotation: f32,
    /// Vertical anamorphic oval bokeh squeeze (`1.0` = spherical, `1.4..=2.0` = cinema oval).
    pub anamorphic: f32,
    /// Corner optical vignetting ("cat's-eye" lemon bokeh near lens edges) in `0.0..=1.0`.
    pub cats_eye: f32,
    /// Spherical aberration outer bokeh rim brightening ("soap-bubble" edge) in `0.0..=1.5`.
    pub rim: f32,
    /// Linear HDR specular highlight emphasis for luminous bokeh discs in `0.0..=5.0`.
    pub highlight_gain: f32,
    /// Linear luminance threshold for HDR specular bokeh emphasis in `0.05..=4.0`.
    pub highlight_threshold: f32,
    /// Longitudinal chromatic aberration (warm/cyan bokeh fringe) in `0.0..=1.5`.
    pub chromatic: f32,
    /// Maximum Circle of Confusion radius in pixels at 1080p reference height in `4.0..=160.0`.
    pub max_radius: f32,
    /// Thin-lens Circle of Confusion sensitivity scale in `0.1..=4.0`.
    pub scale: f32,
}

impl Default for CameraBokeh {
    fn default() -> Self {
        Self {
            blades: 6,
            blade_curvature: 0.22,
            rotation: 15.0,
            anamorphic: 1.0,
            cats_eye: 0.38,
            rim: 0.32,
            highlight_gain: 1.4,
            highlight_threshold: 0.65,
            chromatic: 0.22,
            max_radius: 84.0,
            scale: 1.0,
        }
    }
}

impl CameraBokeh {
    /// Cinema prime bokeh preset with creamy rounded blades and stronger specular discs.
    pub fn cinema() -> Self {
        Self {
            blades: 6,
            blade_curvature: 1.0,
            rotation: 15.0,
            anamorphic: 1.0,
            cats_eye: 0.35,
            rim: 0.28,
            highlight_gain: 1.9,
            highlight_threshold: 0.5,
            chromatic: 0.22,
            max_radius: 112.0,
            scale: 1.65,
        }
    }

    pub fn blades(mut self, blades: u32) -> Self {
        self.blades = blades;
        self
    }

    pub fn curvature(mut self, blade_curvature: f32) -> Self {
        self.blade_curvature = blade_curvature;
        self
    }

    pub fn rotation(mut self, rotation_deg: f32) -> Self {
        self.rotation = rotation_deg;
        self
    }

    pub fn anamorphic(mut self, anamorphic: f32) -> Self {
        self.anamorphic = anamorphic;
        self
    }

    pub fn cats_eye(mut self, cats_eye: f32) -> Self {
        self.cats_eye = cats_eye;
        self
    }

    pub fn rim(mut self, rim: f32) -> Self {
        self.rim = rim;
        self
    }

    pub fn highlights(mut self, gain: f32, threshold: f32) -> Self {
        self.highlight_gain = gain;
        self.highlight_threshold = threshold;
        self
    }

    pub fn chromatic(mut self, chromatic: f32) -> Self {
        self.chromatic = chromatic;
        self
    }

    pub fn max_radius(mut self, max_radius: f32) -> Self {
        self.max_radius = max_radius;
        self
    }

    pub fn scale(mut self, scale: f32) -> Self {
        self.scale = scale;
        self
    }

    /// Clamps every field to its valid optical range and replaces non-finite floats with defaults.
    pub fn resolved(&self) -> Self {
        let def = Self::default();
        let blades = if self.blades == 0 {
            0
        } else {
            self.blades.clamp(3, 12)
        };
        Self {
            blades,
            blade_curvature: finite_or(self.blade_curvature, def.blade_curvature).clamp(0.0, 1.0),
            rotation: finite_or(self.rotation, def.rotation),
            anamorphic: finite_or(self.anamorphic, def.anamorphic).clamp(0.5, 2.5),
            cats_eye: finite_or(self.cats_eye, def.cats_eye).clamp(0.0, 1.0),
            rim: finite_or(self.rim, def.rim).clamp(0.0, 1.5),
            highlight_gain: finite_or(self.highlight_gain, def.highlight_gain).clamp(0.0, 5.0),
            highlight_threshold: finite_or(self.highlight_threshold, def.highlight_threshold)
                .clamp(0.05, 4.0),
            chromatic: finite_or(self.chromatic, def.chromatic).clamp(0.0, 1.5),
            max_radius: finite_or(self.max_radius, def.max_radius).clamp(4.0, 160.0),
            scale: finite_or(self.scale, def.scale).clamp(0.1, 4.0),
        }
    }
}

#[inline]
fn finite_or(v: f32, fallback: f32) -> f32 {
    if v.is_finite() { v } else { fallback }
}

/// Solved area-preserving curved-blade iris outline parameters.
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct ApertureOutline {
    /// Maximum tip radius relative to the unit-area circle (conservative gather bound).
    pub tip_max: f32,
    /// Circular-arc radius of each curved iris blade (`1 / curvature`).
    pub arc_radius: f32,
    /// Offset of each blade arc center from the optical axis so total area equals `PI`.
    pub arc_offset: f32,
    /// Active blade count (`0.0` for pure circle, `3.0..=12.0` for curved polygon).
    pub blades: f32,
}

/// Area-preserving curved-blade iris solver (adapted from `three-cinematic-dof`, MIT).
///
/// Models each iris blade as a circular arc of radius `arc = 1 / curvature` shifted by `d`
/// from the optical axis, solving `d` via 40 bisection iterations over 64 midpoint samples
/// so total aperture area equals `PI` regardless of blade count or curvature.
pub fn compute_aperture_outline(blades: u32, blade_curvature: f32) -> ApertureOutline {
    let n = if blades < 3 || blade_curvature >= 0.995 {
        0
    } else {
        blades.clamp(3, 12)
    };
    if n == 0 {
        return ApertureOutline {
            tip_max: 1.0,
            arc_radius: 1.0,
            arc_offset: 0.0,
            blades: 0.0,
        };
    }

    let curvature = blade_curvature.clamp(0.02, 1.0) as f64;
    let sector = std::f64::consts::TAU / n as f64;
    let arc = 1.0 / curvature;

    let area = |d: f64| -> f64 {
        let mut sum = 0.0_f64;
        for i in 0..64 {
            let a = ((i as f64 + 0.5) / 64.0 - 0.5) * sector;
            let sa = a.sin();
            let r = -d * a.cos() + (arc * arc - d * d * sa * sa).max(0.0).sqrt();
            sum += r * r;
        }
        (sum * std::f64::consts::PI) / 64.0
    };

    let mut lo = 0.0_f64;
    let mut hi = arc;
    for _ in 0..40 {
        let mid = (lo + hi) * 0.5;
        if area(mid) > std::f64::consts::PI {
            lo = mid;
        } else {
            hi = mid;
        }
    }

    let d = (lo + hi) * 0.5;
    let c = (sector * 0.5).cos();
    let tip_max = (arc * arc - d * d * (1.0 - c * c)).max(0.0).sqrt() - d * c;

    ApertureOutline {
        tip_max: (tip_max + 0.002) as f32,
        arc_radius: arc as f32,
        arc_offset: d as f32,
        blades: n as f32,
    }
}

/// Pure CPU reference for the thin-lens signed Circle of Confusion (in pixels at 1080p).
///
/// Negative = foreground (closer than focal plane), `0` = sharp focus, positive = background.
pub fn compute_thin_lens_signed_coc(
    view_depth: f32,
    focus_distance: f32,
    aperture: f32,
    scale: f32,
    max_radius: f32,
    near: f32,
) -> f32 {
    if aperture <= 1e-5 {
        return 0.0;
    }
    let z = view_depth.max(near);
    let zf = focus_distance.max(near);
    let raw = ((z - zf) / z) * aperture * 64.0 * scale;
    raw.clamp(-max_radius, max_radius)
}

/// Packed multi-scale cell pyramid atlas layout (`L1..L5`: cell sizes `2, 4, 8, 16, 32`).
/// All 5 levels sit side-by-side in a single `atlas_w x atlas_h` `rgba16float` texture pair.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct BokehPyramidLayout {
    pub full_w: u32,
    pub full_h: u32,
    pub atlas_w: u32,
    pub atlas_h: u32,
    pub coarse_w: u32,
    pub coarse_h: u32,
    pub tile_w: u32,
    pub tile_h: u32,
    pub w: [u32; 5],
    pub h: [u32; 5],
    pub o: [u32; 5],
}

pub fn compute_bokeh_pyramid_layout(full_w: u32, full_h: u32) -> BokehPyramidLayout {
    let fw = full_w.max(2);
    let fh = full_h.max(2);

    let w1 = fw.div_ceil(2).max(1);
    let h1 = fh.div_ceil(2).max(1);
    let w2 = fw.div_ceil(4).max(1);
    let h2 = fh.div_ceil(4).max(1);
    let w3 = fw.div_ceil(8).max(1);
    let h3 = fh.div_ceil(8).max(1);
    let w4 = fw.div_ceil(16).max(1);
    let h4 = fh.div_ceil(16).max(1);
    let w5 = fw.div_ceil(32).max(1);
    let h5 = fh.div_ceil(32).max(1);

    let o1 = 0;
    let o2 = o1 + w1;
    let o3 = o2 + w2;
    let o4 = o3 + w3;
    let o5 = o4 + w4;

    BokehPyramidLayout {
        full_w: fw,
        full_h: fh,
        atlas_w: o5 + w5,
        atlas_h: h1,
        coarse_w: w1,
        coarse_h: h1,
        tile_w: fw.div_ceil(BOKEH_TILE_SIZE).max(1),
        tile_h: fh.div_ceil(BOKEH_TILE_SIZE).max(1),
        w: [w1, w2, w3, w4, w5],
        h: [h1, h2, h3, h4, h5],
        o: [o1, o2, o3, o4, o5],
    }
}

/// 176-byte uniform buffer matching `BokehUniforms` in `bokeh_*.wgsl`.
///
/// Layout:
/// - `b0`: `(fullW, fullH, maxRadiusPx, blades)`
/// - `b1`: `(bladeCurvature, rotationRad, anamorphic, catsEye)`
/// - `b2`: `(rim, highlightGain, highlightThreshold, chromatic)`
/// - `b3`: `(frameIndex, bokehScale, tipMax, arcRadius)`
/// - `b4`: `(arcOffset, atlasW, atlasH, sideFlag: 0=near, 1=far)`
/// - `b5`: `(o1, o2, o3, o4)`
/// - `b6`: `(o5, w1, h1, w2)`
/// - `b7`: `(h2, w3, h3, w4)`
/// - `b8`: `(maxNearCoc, maxFarCoc, tileMaskW, tileMaskH)`
/// - `b9`: `(stageBgLinR, stageBgLinG, stageBgLinB, 0)`
/// - `b10`: `(focusDistance, aperture, nearPlane, 0)`
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Pod, Zeroable)]
pub struct BokehUniforms {
    pub b0: [f32; 4],
    pub b1: [f32; 4],
    pub b2: [f32; 4],
    pub b3: [f32; 4],
    pub b4: [f32; 4],
    pub b5: [f32; 4],
    pub b6: [f32; 4],
    pub b7: [f32; 4],
    pub b8: [f32; 4],
    pub b9: [f32; 4],
    pub b10: [f32; 4],
}

impl BokehUniforms {
    /// Attaches linear stage background color and thin-lens camera parameters used by
    /// `bokeh_composite_compute.wgsl` (non-black near-fringe backdrop) and `bokeh_coc_special.wgsl`.
    #[inline]
    pub fn with_scene_context(
        mut self,
        bg_lin: [f32; 3],
        focus_dist: f32,
        aperture: f32,
        near_plane: f32,
    ) -> Self {
        self.b9 = [bg_lin[0], bg_lin[1], bg_lin[2], 0.0];
        self.b10 = [focus_dist, aperture, near_plane, 0.0];
        self
    }
}

/// Packs resolved bokeh settings and pyramid layout into a 144-byte [`BokehUniforms`] struct
/// with conservative active-depth CoC bounds set to `max_radius`.
pub fn pack_bokeh_uniforms(
    bokeh: &CameraBokeh,
    full_w: u32,
    full_h: u32,
    frame_index: u32,
    side_flag: f32,
) -> BokehUniforms {
    let resolved = bokeh.resolved();
    let res_scale = (full_h.max(1) as f32) / 1080.0;
    let max_r = (resolved.max_radius * res_scale).clamp(4.0, 240.0);
    pack_bokeh_uniforms_with_bounds(bokeh, full_w, full_h, frame_index, side_flag, max_r, max_r)
}

/// Packs resolved bokeh settings, pyramid layout, and exact active-depth CoC bounds
/// (`max_near_coc`, `max_far_coc` in px) into a 144-byte [`BokehUniforms`] struct.
pub fn pack_bokeh_uniforms_with_bounds(
    bokeh: &CameraBokeh,
    full_w: u32,
    full_h: u32,
    frame_index: u32,
    side_flag: f32,
    max_near_coc: f32,
    max_far_coc: f32,
) -> BokehUniforms {
    let bokeh = bokeh.resolved();
    let layout = compute_bokeh_pyramid_layout(full_w, full_h);
    let outline = compute_aperture_outline(bokeh.blades, bokeh.blade_curvature);
    let res_scale = (full_h.max(1) as f32) / 1080.0;

    BokehUniforms {
        b0: [
            layout.full_w as f32,
            layout.full_h as f32,
            (bokeh.max_radius * res_scale).clamp(4.0, 240.0),
            outline.blades,
        ],
        b1: [
            bokeh.blade_curvature,
            bokeh.rotation * (std::f32::consts::PI / 180.0),
            bokeh.anamorphic,
            bokeh.cats_eye,
        ],
        b2: [
            bokeh.rim,
            bokeh.highlight_gain,
            bokeh.highlight_threshold,
            bokeh.chromatic,
        ],
        b3: [
            frame_index as f32,
            bokeh.scale,
            outline.tip_max,
            outline.arc_radius,
        ],
        b4: [
            outline.arc_offset,
            layout.atlas_w as f32,
            layout.atlas_h as f32,
            side_flag,
        ],
        b5: [
            layout.o[0] as f32,
            layout.o[1] as f32,
            layout.o[2] as f32,
            layout.o[3] as f32,
        ],
        b6: [
            layout.o[4] as f32,
            layout.w[0] as f32,
            layout.h[0] as f32,
            layout.w[1] as f32,
        ],
        b7: [
            layout.h[1] as f32,
            layout.w[2] as f32,
            layout.h[2] as f32,
            layout.w[3] as f32,
        ],
        b8: [
            max_near_coc.max(0.0),
            max_far_coc.max(0.0),
            layout.tile_w as f32,
            layout.tile_h as f32,
        ],
        b9: [0.0; 4],
        b10: [1000.0, 0.0, 10.0, 0.0],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::{PI, TAU};
    use std::mem::size_of;

    #[test]
    fn uniform_struct_size_matches_wgsl() {
        assert_eq!(size_of::<BokehUniforms>(), BOKEH_UNIFORM_BYTES);
        assert_eq!(size_of::<BokehUniforms>(), 176);
        assert_eq!(size_of::<BokehUniforms>() % 16, 0);
    }

    #[test]
    fn thin_lens_signed_coc_matches_reference() {
        assert!((compute_thin_lens_signed_coc(1000.0, 1000.0, 1.5, 1.0, 84.0, 10.0)).abs() < 1e-6);
        assert_eq!(
            compute_thin_lens_signed_coc(400.0, 1000.0, 0.0, 1.0, 84.0, 10.0),
            0.0
        );

        let near_coc = compute_thin_lens_signed_coc(700.0, 1000.0, 1.0, 1.0, 96.0, 10.0);
        let far_coc = compute_thin_lens_signed_coc(1300.0, 1000.0, 1.0, 1.0, 96.0, 10.0);
        assert!(near_coc < 0.0);
        assert!(far_coc > 0.0);
        assert!(near_coc.abs() > far_coc.abs());

        assert_eq!(
            compute_thin_lens_signed_coc(50.0, 2000.0, 4.0, 1.0, 84.0, 10.0),
            -84.0
        );
        assert_eq!(
            compute_thin_lens_signed_coc(8000.0, 200.0, 4.0, 1.0, 84.0, 10.0),
            84.0
        );
    }

    #[test]
    fn aperture_outline_preserves_unit_circle_area() {
        let circle = compute_aperture_outline(0, 0.2);
        assert_eq!(
            circle,
            ApertureOutline {
                tip_max: 1.0,
                arc_radius: 1.0,
                arc_offset: 0.0,
                blades: 0.0,
            }
        );

        let round_blades = compute_aperture_outline(6, 1.0);
        assert_eq!(round_blades.blades, 0.0);
        assert_eq!(round_blades.tip_max, 1.0);

        for blades in [3, 5, 6, 7, 8, 9] {
            let o = compute_aperture_outline(blades, 0.05);
            assert_eq!(o.blades, blades as f32);
            assert!(o.tip_max > 1.0);
            assert!((o.arc_radius - 20.0).abs() < 1e-4);
            assert!(o.arc_offset > 0.0);

            let sector = TAU / blades as f64;
            let arc = o.arc_radius as f64;
            let d = o.arc_offset as f64;
            let mut sum = 0.0_f64;
            for i in 0..64 {
                let a = ((i as f64 + 0.5) / 64.0 - 0.5) * sector;
                let sa = a.sin();
                let r = -d * a.cos() + (arc * arc - d * d * sa * sa).max(0.0).sqrt();
                sum += r * r;
            }
            let area = (sum * PI) / 64.0;
            assert!(
                (area - PI).abs() < 0.005,
                "blades={blades} area={area} expected ~{PI}"
            );
        }
    }

    #[test]
    fn pyramid_layout_and_packing_match_ts() {
        let layout = compute_bokeh_pyramid_layout(1920, 1080);
        assert_eq!(layout.w, [960, 480, 240, 120, 60]);
        assert_eq!(layout.h, [540, 270, 135, 68, 34]);
        assert_eq!(layout.o, [0, 960, 1440, 1680, 1800]);
        assert_eq!(layout.atlas_w, 1860);
        assert_eq!(layout.atlas_h, 540);
        assert_eq!(layout.coarse_w, 960);
        assert_eq!(layout.coarse_h, 540);
        assert_eq!(layout.tile_w, 96);
        assert_eq!(layout.tile_h, 54);

        let clamped_low = CameraBokeh::default().blades(2).resolved();
        assert_eq!(clamped_low.blades, 3);
        let clamped_high = CameraBokeh::default().blades(20).resolved();
        assert_eq!(clamped_high.blades, 12);
        let round = CameraBokeh::default().blades(0).resolved();
        assert_eq!(round.blades, 0);

        let bokeh = CameraBokeh::default()
            .blades(6)
            .curvature(0.08)
            .rotation(20.0)
            .anamorphic(1.35)
            .cats_eye(0.45)
            .rim(0.4)
            .highlights(2.0, 0.5)
            .chromatic(0.3)
            .max_radius(110.0)
            .scale(1.2);

        let u1080 = pack_bokeh_uniforms(&bokeh, 1920, 1080, 12, 1.0);
        assert!((u1080.b0[2] - 110.0).abs() < 1e-4);
        assert_eq!(u1080.b0[3], 6.0);
        assert_eq!(u1080.b4[1], 1860.0);
        assert_eq!(u1080.b4[3], 1.0);
        assert_eq!(u1080.b8, [110.0, 110.0, 96.0, 54.0]);

        let u_bounded = pack_bokeh_uniforms_with_bounds(&bokeh, 1920, 1080, 12, 1.0, 0.0, 24.5);
        assert_eq!(u_bounded.b8, [0.0, 24.5, 96.0, 54.0]);

        let u4k = pack_bokeh_uniforms(&bokeh, 3840, 2160, 12, 0.0);
        assert!((u4k.b0[2] - 220.0).abs() < 1e-4);
        assert_eq!(u4k.b4[3], 0.0);
        assert_eq!(u4k.b8, [220.0, 220.0, 192.0, 108.0]);

        let bytes = bytemuck::bytes_of(&u4k);
        assert_eq!(bytes.len(), BOKEH_UNIFORM_BYTES);
        for chunk in bytes.chunks_exact(4) {
            let v = f32::from_ne_bytes(chunk.try_into().unwrap());
            assert!(v.is_finite());
        }
    }
}
