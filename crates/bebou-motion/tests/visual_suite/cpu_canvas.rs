//! CPU visual invariants for `Canvas2D`: shapes, gradients, blend modes, clip stacks,
//! typography, SVG/accent icons, DPR scaling invariance, premul roundtrip, and drop-shadow
//! offscreen buffer padding & monotonic radial decay.

use bebou_motion::prelude::*;

use crate::oracle::{EdgeSide, ImageBuf, Roi, assert_visual, px_luma};

const TEST_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <circle cx="24" cy="24" r="20" fill="#38BDF8"/>
  <rect x="14" y="14" width="20" height="20" rx="4" fill="#F8FAFC"/>
</svg>"##;

#[test]
fn fill_and_stroke_rect_exact_bounds() {
    let mut c = Canvas2D::new(200.0, 120.0, 1.0);
    c.fill_rect(40.0, 20.0, 100.0, 60.0, Color::from_hex("#2563EB"));
    let img = ImageBuf::from_canvas(&c);
    let geom = img
        .centroid_and_bbox(|p| p[3] > 200)
        .expect("rect should draw pixels");
    assert!((geom.cx - 90.0).abs() <= 1.0, "cx={}", geom.cx);
    assert!((geom.cy - 50.0).abs() <= 1.0, "cy={}", geom.cy);
    assert_eq!((geom.min_x, geom.min_y, geom.max_x, geom.max_y), (40, 20, 139, 79));
}

#[test]
fn rounded_rect_corners_are_transparent() {
    let mut c = Canvas2D::new(160.0, 120.0, 1.0);
    c.fill_rounded_rect(0.0, 0.0, 160.0, 120.0, 28.0, Color::WHITE);
    let img = ImageBuf::from_canvas(&c);
    let corners = Roi::CornerTriangles {
        x: 0.0,
        y: 0.0,
        w: 160.0,
        h: 120.0,
        r: 28.0,
        margin: 2.0,
    };
    let st = img.stats(&corners);
    assert_visual(
        "cpu_canvas_rounded_corners",
        st.max_rgba[3] == 0,
        &img,
        None,
        format!("expected 0 alpha in corner triangles, got {}", st.max_rgba[3]),
    );
}

#[test]
fn stroke_rounded_rect_hollow_interior() {
    let mut c = Canvas2D::new(160.0, 120.0, 1.0);
    c.stroke_rounded_rect(10.0, 10.0, 140.0, 100.0, 16.0, 4.0, Color::from_hex("#10B981"));
    let img = ImageBuf::from_canvas(&c);
    let center = img.stats(&Roi::Rect {
        x: 30,
        y: 30,
        w: 100,
        h: 60,
    });
    assert_eq!(center.max_rgba[3], 0, "interior must remain transparent");
    let full = img.stats(&Roi::Full);
    assert!(full.nonzero_alpha_frac > 0.05);
}

#[test]
fn circle_fill_and_stroke_symmetry() {
    let mut c = Canvas2D::new(140.0, 140.0, 1.0);
    c.fill_circle(70.0, 70.0, 44.0, Color::from_hex("#F97316"));
    c.stroke_circle(70.0, 70.0, 56.0, 3.0, Color::from_hex("#38BDF8"));
    let img = ImageBuf::from_canvas(&c);
    let geom = img.centroid_and_bbox(|p| p[3] > 128).unwrap();
    assert!((geom.cx - 70.0).abs() <= 1.0);
    assert!((geom.cy - 70.0).abs() <= 1.0);
    assert_eq!(img.perimeter_max_alpha(2), 0);
}

#[test]
fn line_polyline_and_polygon_render() {
    let mut c = Canvas2D::new(220.0, 120.0, 1.0);
    c.draw_line(10.0, 20.0, 210.0, 20.0, 4.0, Color::from_hex("#EF4444"));
    c.draw_polyline(
        &[(20.0, 50.0), (110.0, 80.0), (200.0, 50.0)],
        3.0,
        Color::from_hex("#38BDF8"),
        false,
        true,
    );
    c.fill_polygon(
        &[(80.0, 90.0), (140.0, 90.0), (110.0, 115.0)],
        Color::from_hex("#10B981"),
    );
    let img = ImageBuf::from_canvas(&c);
    assert!(img.stats(&Roi::Rect { x: 20, y: 18, w: 180, h: 4 }).mean_rgba[0] > 160.0);
    assert!(img.stats(&Roi::Rect { x: 95, y: 92, w: 30, h: 18 }).mean_rgba[1] > 80.0);
}

#[test]
fn linear_gradient_rect_monotonic_across_axis() {
    let mut c = Canvas2D::new(200.0, 80.0, 1.0);
    c.fill_linear_gradient_rect(
        0.0,
        0.0,
        200.0,
        80.0,
        0.0,
        0.0,
        40.0,
        200.0,
        40.0,
        &[(0.0, Color::BLACK), (1.0, Color::WHITE)],
    );
    let img = ImageBuf::from_canvas(&c);
    let mut prev = -0.1f32;
    for x in (5..195).step_by(10) {
        let l = img.luma_at(x, 40);
        assert!(l >= prev - 0.01, "non-monotonic gradient at x={x}: {l} < {prev}");
        prev = l;
    }
    assert!(img.luma_at(5, 40) < 0.1 && img.luma_at(195, 40) > 0.9);
}

#[test]
fn radial_gradient_circle_and_ellipse_peak_at_center() {
    let mut c = Canvas2D::new(200.0, 140.0, 1.0);
    c.fill_radial_gradient_ellipse(
        100.0,
        70.0,
        70.0,
        40.0,
        &[(0.0, Color::WHITE), (1.0, Color::rgba(255, 255, 255, 0.0))],
    );
    let img = ImageBuf::from_canvas(&c);
    assert!(img.px(100, 70)[3] >= 250);
    assert!(img.px(135, 70)[3] > img.px(165, 70)[3]);
    assert_eq!(img.px(100, 10)[3], 0);
}

#[test]
fn blend_mode_lighter_brightens_overlap_and_multiply_darkens() {
    let mut c_add = Canvas2D::new(120.0, 120.0, 1.0);
    c_add.fill_rect(10.0, 10.0, 70.0, 70.0, Color::rgb(100, 100, 100));
    c_add.set_blend_mode(BlendMode::Lighter);
    c_add.fill_rect(40.0, 40.0, 70.0, 70.0, Color::rgb(100, 100, 100));
    let img_add = ImageBuf::from_canvas(&c_add);
    assert!(img_add.px(60, 60)[0] > img_add.px(20, 20)[0] + 50);

    let mut c_mul = Canvas2D::new(120.0, 120.0, 1.0);
    c_mul.fill_rect(10.0, 10.0, 70.0, 70.0, Color::rgb(200, 200, 200));
    c_mul.set_blend_mode(BlendMode::Multiply);
    c_mul.fill_rect(40.0, 40.0, 70.0, 70.0, Color::rgb(128, 128, 128));
    let img_mul = ImageBuf::from_canvas(&c_mul);
    assert!(img_mul.px(60, 60)[0] < img_mul.px(20, 20)[0] - 50);
}

#[test]
fn nested_clip_rect_rounded_polygon_never_leaks_and_restores() {
    let mut c = Canvas2D::new(160.0, 160.0, 1.0);
    c.save();
    c.clip_rect(20.0, 20.0, 120.0, 120.0);
    c.clip_rounded_rect(30.0, 30.0, 100.0, 100.0, 24.0);
    c.fill_rect(0.0, 0.0, 160.0, 160.0, Color::from_hex("#38BDF8"));
    c.restore();

    let img = ImageBuf::from_canvas(&c);
    // Outside [30..130] must be completely empty
    assert_eq!(img.stats(&Roi::EdgeStrip { side: EdgeSide::Top, thickness: 28 }).max_rgba[3], 0);
    assert_eq!(img.stats(&Roi::EdgeStrip { side: EdgeSide::Bottom, thickness: 28 }).max_rgba[3], 0);
    // Rounded corners inside [30..130] must also be 0
    let corners = Roi::CornerTriangles {
        x: 30.0,
        y: 30.0,
        w: 100.0,
        h: 100.0,
        r: 24.0,
        margin: 2.0,
    };
    assert_eq!(img.stats(&corners).max_rgba[3], 0);

    // After restore, drawing at (5,5) must succeed
    c.fill_rect(2.0, 2.0, 10.0, 10.0, Color::WHITE);
    assert_eq!(ImageBuf::from_canvas(&c).px(5, 5)[3], 255);
}

#[test]
fn svg_direct_and_alpha_fallback_both_render() {
    let mut c1 = Canvas2D::new(80.0, 80.0, 2.0);
    let _ = c1.draw_svg(TEST_SVG, 16.0, 16.0, 48.0, 48.0);
    let img1 = ImageBuf::from_canvas(&c1);
    assert!(img1.stats(&Roi::Full).nonzero_alpha_frac > 0.20);

    let mut c2 = Canvas2D::new(80.0, 80.0, 2.0);
    c2.set_alpha(0.5);
    let _ = c2.draw_svg(TEST_SVG, 16.0, 16.0, 48.0, 48.0);
    let img2 = ImageBuf::from_canvas(&c2);
    assert!(img2.stats(&Roi::Full).max_rgba[3] <= 140);
    assert!(img2.stats(&Roi::Full).nonzero_alpha_frac > 0.20);
}

macro_rules! test_accent_icon {
    ($name:ident, $kind:expr) => {
        #[test]
        fn $name() {
            let mut c = Canvas2D::new(64.0, 64.0, 2.0);
            draw_accent_icon(&mut c, $kind, 32.0, 32.0, 28.0, Color::from_hex("#FBBF24"));
            let img = ImageBuf::from_canvas(&c);
            let geom = img
                .centroid_and_bbox(|p| p[3] > 64)
                .expect("accent icon must render pixels");
            assert!((geom.cx - 64.0).abs() <= 14.0, "cx={}", geom.cx);
            assert!((geom.cy - 64.0).abs() <= 14.0, "cy={}", geom.cy);
        }
    };
}

test_accent_icon!(accent_icon_bolt_renders_centered, AccentIconKind::Bolt);
test_accent_icon!(accent_icon_spark_renders_centered, AccentIconKind::Spark);
test_accent_icon!(accent_icon_arrow_renders_centered, AccentIconKind::Arrow);
test_accent_icon!(accent_icon_check_renders_centered, AccentIconKind::Check);

#[test]
fn typography_alignment_tracking_gradient_and_stroked() {
    let style_tight = FontStyle::display(32.0, 700);
    let style_wide = FontStyle::display(32.0, 700).with_letter_spacing(6.0);
    let mut c = Canvas2D::new(400.0, 120.0, 1.0);
    let (w_tight, _) = c.measure_text("MOTION", &style_tight);
    let (w_wide, _) = c.measure_text("MOTION", &style_wide);
    assert!(w_wide > w_tight + 20.0, "tracking must widen text: {w_wide} vs {w_tight}");

    c.draw_text_gradient(
        "MOTION",
        200.0,
        40.0,
        &style_tight,
        &[Color::from_hex("#EF4444"), Color::from_hex("#3B82F6")],
        TextAlign::Center,
        TextBaseline::Middle,
    );
    let img = ImageBuf::from_canvas(&c);
    let geom = img.centroid_and_bbox(|p| p[3] > 80).unwrap();
    assert!((geom.cx - 200.0).abs() < 12.0, "centered text cx={}", geom.cx);

    let mut c2 = Canvas2D::new(300.0, 100.0, 1.0);
    c2.draw_text_stroked(
        "POP",
        150.0,
        50.0,
        &FontStyle::display(48.0, 800),
        Color::from_hex("#FFD23F"),
        Color::from_hex("#18181B"),
        6.0,
        TextAlign::Center,
        TextBaseline::Middle,
    );
    let img2 = ImageBuf::from_canvas(&c2);
    let dark_stroke = img2
        .rgba
        .chunks_exact(4)
        .filter(|p| p[3] > 180 && px_luma([p[0], p[1], p[2], p[3]]) < 0.25)
        .count();
    let bright_fill = img2
        .rgba
        .chunks_exact(4)
        .filter(|p| p[3] > 180 && p[0] > 200 && p[1] > 170)
        .count();
    assert!(dark_stroke > 150 && bright_fill > 150);
}

#[test]
fn dpr_geometry_invariance_1x_2x_3x() {
    let mut cxs = Vec::new();
    for dpr in [1.0_f32, 2.0, 3.0] {
        let mut c = Canvas2D::new(160.0, 100.0, dpr);
        c.fill_rounded_rect(30.0, 20.0, 100.0, 60.0, 14.0, Color::from_hex("#10B981"));
        let img = ImageBuf::from_canvas(&c);
        let g = img.centroid_and_bbox(|p| p[3] > 128).unwrap();
        cxs.push((g.cx / dpr, g.cy / dpr, g.width() as f32 / dpr, g.height() as f32 / dpr));
    }
    for &(cx, cy, w, h) in &cxs {
        assert!((cx - 80.0).abs() <= 1.2, "cx={cx}");
        assert!((cy - 50.0).abs() <= 1.2, "cy={cy}");
        assert!((w - 100.0).abs() <= 2.0, "w={w}");
        assert!((h - 60.0).abs() <= 2.0, "h={h}");
    }
}

#[test]
fn premul_and_straight_alpha_roundtrip_zero_orphan_rgb() {
    let mut c = Canvas2D::new(120.0, 60.0, 1.0);
    for (i, a) in [0.0_f32, 0.05, 0.25, 0.5, 0.85, 1.0].iter().enumerate() {
        c.fill_rect(
            i as f32 * 20.0,
            0.0,
            20.0,
            60.0,
            Color::rgba(180, 90, 240, *a),
        );
    }
    let straight_clone = c.as_straight_rgba();
    let straight_into = c.into_straight_rgba();
    assert_eq!(straight_clone, straight_into);
    for px in straight_into.chunks_exact(4) {
        if px[3] == 0 {
            assert_eq!((px[0], px[1], px[2]), (0, 0, 0), "orphan RGB on alpha==0 pixel");
        }
    }
}

macro_rules! test_drop_shadow_pad_and_decay {
    ($name:ident, $blur:expr, $dpr:expr) => {
        #[test]
        fn $name() {
            let blur: f32 = $blur;
            let dpr: f32 = $dpr;
            let pad = (blur * 1.5).ceil() + 6.0;
            let box_w = 80.0_f32;
            let box_h = 50.0_f32;
            let cw = box_w + pad * 2.0;
            let ch = box_h + pad * 2.0;
            let mut c = Canvas2D::new(cw, ch, dpr);
            c.draw_drop_shadow_rounded_rect(
                pad,
                pad,
                box_w,
                box_h,
                12.0,
                0.0,
                0.0,
                blur,
                Color::rgba(0, 0, 0, 0.8),
            );
            let img = ImageBuf::from_canvas(&c);
            // Outer 1px perimeter must have ZERO alpha (proves pad_px never underflows SpreadMode::Pad).
            let perim = img.perimeter_max_alpha(1);
            assert_visual(
                stringify!($name),
                perim <= 1,
                &img,
                None,
                format!("shadow leaked onto outer perimeter (alpha={perim}) at blur={blur}, dpr={dpr}"),
            );
            // Center must be opaque-ish (alpha >= 180)
            let center_a = img.px(img.w / 2, img.h / 2)[3];
            assert!(center_a >= 140, "center shadow alpha too low: {center_a}");
            // Monotonic outward decay along right ray from box edge
            let cy = img.h / 2;
            let start_x = ((pad + box_w) * dpr) as u32;
            let mut prev = img.px(start_x.min(img.w - 1), cy)[3];
            for x in (start_x + 1)..img.w {
                let a = img.px(x, cy)[3];
                assert!(
                    a <= prev + 1,
                    "non-monotonic shadow decay at x={x}: {a} > {prev} (blur={blur}, dpr={dpr})"
                );
                prev = a;
            }
        }
    };
}

test_drop_shadow_pad_and_decay!(drop_shadow_blur_0_0_dpr1, 0.0, 1.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_0_5_dpr1, 0.5, 1.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_1_0_dpr1, 1.0, 1.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_1_2_dpr1, 1.2, 1.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_2_0_dpr1, 2.0, 1.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_8_0_dpr1, 8.0, 1.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_24_0_dpr1, 24.0, 1.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_1_0_dpr2, 1.0, 2.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_16_0_dpr2, 16.0, 2.0);
test_drop_shadow_pad_and_decay!(drop_shadow_blur_36_0_dpr2, 36.0, 2.0);

#[test]
fn vertical_vignette_mask_fades_top_and_bottom() {
    let mut c = Canvas2D::new(100.0, 200.0, 1.0);
    c.fill_rect(0.0, 0.0, 100.0, 200.0, Color::WHITE);
    c.apply_vertical_vignette_mask(0.20, 0.20);
    let img = ImageBuf::from_canvas(&c);
    assert!(img.px(50, 1)[3] < 20, "top edge should fade near 0");
    assert!(img.px(50, 100)[3] >= 250, "middle must remain opaque");
    assert!(img.px(50, 198)[3] < 20, "bottom edge should fade near 0");
}
