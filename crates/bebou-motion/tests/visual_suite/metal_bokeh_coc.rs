//! Metal GPU visual invariants for Cinema Bokeh, `bokeh_coc.wgsl` + `bokeh_coc_special.wgsl`
//! (`LiquidGlass3D` & `DitherWaveCard` CoC), near-field light-background compositing,
//! `Rgba16Float` `f16` finiteness, iris geometry, anamorphic/cats-eye/LoCA, and rack focus.

use bebou_motion::blocks::DitherWaveCardOptions;
use bebou_motion::prelude::*;

use crate::gpu_pool::{render_oracle, render_rgba};
use crate::oracle::{Roi, assert_visual};

fn set_cam_bokeh(stage: &Stage, aperture: f64, focus_dist: f64, bokeh: CameraBokeh) {
    stage.camera.set_aperture(aperture);
    stage.camera.set_focus_distance(focus_dist);
    stage.camera.set_bokeh(bokeh);
}

fn point_light_stage(
    z: f64,
    bg: Color,
    emissive: f64,
    aperture: f64,
    focus_dist: f64,
    bokeh: CameraBokeh,
) -> Stage {
    let mut stage = Stage::new().bg(bg);
    set_cam_bokeh(&stage, aperture, focus_dist, bokeh);
    let dot = UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::WHITE))
        .size(44.0, 44.0)
        .pos(0.0, 0.0, z)
        .emissive(emissive);
    stage.add(dot);
    stage
}

fn focal_glass_stage(mat: LiquidGlassMaterial, aperture: f64) -> Stage {
    let mut stage = Stage::new().bg(Color::from_hex("#0A1D42"));
    set_cam_bokeh(&stage, aperture, 1000.0, CameraBokeh::default().max_radius(48.0));
    let bg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1D4ED8")))
        .size(2200.0, 1000.0)
        .pos(0.0, 0.0, -520.0);
    let glass = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: mat,
        width: 480.0,
        height: 480.0,
        depth: 64.0,
        corner_radius: 56.0,
        bevel: 22.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(0.0, 0.0, 0.0);
    stage.add(bg);
    stage.add(glass);
    stage
}

macro_rules! focal_glass_coc_test {
    ($name:ident, $mat:expr) => {
        #[test]
        fn $name() {
            let mut stage = focal_glass_stage($mat, 2.0);
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite(), "HDR must be finite for {:?}", $mat);
            assert!(f.bokeh_ran, "deep backdrop must trigger bokeh");
            let coc = f.coc.as_ref().expect("CoC buffer expected");
            let cx = coc.w / 2;
            let cy = coc.h / 2;
            let interior = Roi::Rect {
                x: cx.saturating_sub(14),
                y: cy.saturating_sub(14),
                w: 28,
                h: 28,
            };
            let bg_corner = Roi::Rect {
                x: 8,
                y: 8,
                w: 20,
                h: 20,
            };
            let slab_coc = coc.mean_channel(&interior, 0).abs();
            let bg_coc = coc.mean_channel(&bg_corner, 0).abs();
            assert_visual(
                stringify!($name),
                slab_coc < 1.5 && bg_coc > 2.5,
                &f.img,
                None,
                format!(
                    "{:?} focal CoC wrong: slab_coc={slab_coc:.2} (expected <1.5), bg_coc={bg_coc:.2} (expected >2.5)",
                    $mat
                ),
            );
        }
    };
}

focal_glass_coc_test!(focal_glass_coc_clear, LiquidGlassMaterial::Clear);
focal_glass_coc_test!(focal_glass_coc_frosted, LiquidGlassMaterial::Frosted);
focal_glass_coc_test!(focal_glass_coc_obsidian, LiquidGlassMaterial::Obsidian);
focal_glass_coc_test!(focal_glass_coc_amber, LiquidGlassMaterial::Amber);
focal_glass_coc_test!(focal_glass_coc_chrome, LiquidGlassMaterial::Chrome);
focal_glass_coc_test!(focal_glass_coc_aluminium, LiquidGlassMaterial::Aluminium);
focal_glass_coc_test!(focal_glass_coc_liquid, LiquidGlassMaterial::Liquid);
focal_glass_coc_test!(focal_glass_coc_satin, LiquidGlassMaterial::Satin);

#[test]
fn focal_liquid_glass_aperture_diff_no_white_halo_bleed() {
    let mut s_off = focal_glass_stage(LiquidGlassMaterial::ObsidianGlass, 0.0);
    let mut s_on = focal_glass_stage(LiquidGlassMaterial::ObsidianGlass, 2.0);
    let img_off = render_rgba(480, 270, &mut s_off, 0.0);
    let f_on = render_oracle(480, 270, &mut s_on, 0.0);
    assert!(f_on.bokeh_ran);

    let ring = Roi::RoundedRectRing {
        x: 180.0,
        y: 75.0,
        w: 120.0,
        h: 120.0,
        r: 14.0,
        pad_in: 6.0,
        pad_out: 26.0,
    };
    let d = img_off.diff(&f_on.img, &ring);
    assert_visual(
        "focal_glass_no_white_halo_bleed",
        d.max_brightening < 0.14 && d.mean_abs_luma < 0.04,
        &f_on.img,
        Some(&img_off),
        format!(
            "focal LiquidGlass3D bled white bokeh halo! max_brightening={:.3}, mean_abs_luma={:.4}",
            d.max_brightening, d.mean_abs_luma
        ),
    );
}

#[test]
fn focal_dither_wave_card_writes_near_zero_coc() {
    let mut stage = Stage::new().bg(Color::from_hex("#0A1D42"));
    set_cam_bokeh(&stage, 2.0, 1000.0, CameraBokeh::default().max_radius(48.0));
    let bg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1E3A8A")))
        .size(2600.0, 1500.0)
        .pos(0.0, 0.0, -520.0);
    let dw = DitherWaveCard::new(DitherWaveCardOptions {
        width: 520.0,
        height: 360.0,
        progress: 0.45,
        ..DitherWaveCardOptions::new(
            ui::box_().full_size().bg(Color::from_hex("#FFFFFF")),
            ui::box_().full_size().bg(Color::from_hex("#18181B")),
        )
    })
    .pos(0.0, 0.0, 0.0);
    stage.add(bg);
    stage.add(dw);

    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.bokeh_ran);
    let coc = f.coc.as_ref().expect("CoC buffer expected");
    let center = Roi::Rect {
        x: coc.w / 2 - 14,
        y: coc.h / 2 - 10,
        w: 28,
        h: 20,
    };
    let corner = Roi::Rect { x: 6, y: 6, w: 18, h: 18 };
    let c_coc = coc.mean_channel(&center, 0).abs();
    let bg_coc = coc.mean_channel(&corner, 0).abs();
    assert_visual(
        "focal_dither_wave_coc",
        c_coc < 1.5 && bg_coc > 2.5,
        &f.img,
        None,
        format!("DitherWaveCard focal CoC wrong: card={c_coc:.2}, bg={bg_coc:.2}"),
    );
}

#[test]
fn focal_dither_wave_card_aperture_diff_no_halo() {
    let make = |ap: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#0A1D42"));
        set_cam_bokeh(&stage, ap, 1000.0, CameraBokeh::default().max_radius(48.0));
        let bg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1E3A8A")))
            .size(2200.0, 1000.0)
            .pos(0.0, 0.0, -520.0);
        let dw = DitherWaveCard::new(DitherWaveCardOptions {
            width: 480.0,
            height: 320.0,
            progress: 0.0,
            ..DitherWaveCardOptions::new(
                ui::box_().full_size().bg(Color::WHITE),
                ui::box_().full_size().bg(Color::BLACK),
            )
        })
        .pos(0.0, 0.0, 0.0);
        stage.add(bg);
        stage.add(dw);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let off = make(0.0);
    let on = make(2.0);
    let ring = Roi::RoundedRectRing {
        x: 120.0,
        y: 63.0,
        w: 80.0,
        h: 54.0,
        r: 4.0,
        pad_in: 6.0,
        pad_out: 20.0,
    };
    let d = off.diff(&on, &ring);
    assert_visual(
        "focal_dither_wave_no_halo",
        d.max_brightening < 0.12,
        &on,
        Some(&off),
        format!("focal DitherWaveCard leaked bokeh halo: max_brightening={:.3}", d.max_brightening),
    );
}

#[test]
fn out_of_focus_liquid_glass_triggers_bokeh_and_blurs() {
    let make = |ap: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
        set_cam_bokeh(&stage, ap, 1000.0, CameraBokeh::default().max_radius(48.0));
        let glass = LiquidGlass3D::new(LiquidGlass3DOptions {
            material: LiquidGlassMaterial::Chrome,
            width: 480.0,
            height: 480.0,
            depth: 60.0,
            layout: Some(LiquidGlassLayout::Die),
            title: Some("A".to_string()),
            ..Default::default()
        })
        .pos(0.0, 0.0, -560.0);
        stage.add(glass);
        render_oracle(320, 180, &mut stage, 0.0)
    };
    let sharp = make(0.0);
    let blur = make(2.4);
    assert!(blur.bokeh_ran, "out-of-focus LiquidGlass3D must trigger bokeh pass");
    let roi = Roi::Rect { x: 100, y: 30, w: 120, h: 120 };
    let e_sharp = sharp.img.hf_gradient_energy(&roi);
    let e_blur = blur.img.hf_gradient_energy(&roi);
    assert_visual(
        "oof_liquid_glass_blurs",
        e_blur < e_sharp * 0.85,
        &blur.img,
        Some(&sharp.img),
        format!("out-of-focus LiquidGlass3D did not blur: sharp={e_sharp:.4}, blur={e_blur:.4}"),
    );
}

#[test]
fn out_of_focus_dither_wave_card_triggers_bokeh_and_blurs() {
    let make = |ap: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
        set_cam_bokeh(&stage, ap, 1000.0, CameraBokeh::default().max_radius(48.0));
        let dw = DitherWaveCard::new(DitherWaveCardOptions {
            width: 520.0,
            height: 360.0,
            progress: 0.5,
            ..DitherWaveCardOptions::new(
                ui::box_().full_size().bg(Color::WHITE),
                ui::box_().full_size().bg(Color::from_hex("#18181B")),
            )
        })
        .pos(0.0, 0.0, -560.0);
        stage.add(dw);
        render_oracle(320, 180, &mut stage, 0.0)
    };
    let sharp = make(0.0);
    let blur = make(2.4);
    assert!(blur.bokeh_ran, "out-of-focus DitherWaveCard must trigger bokeh pass");
    let roi = Roi::Rect { x: 100, y: 40, w: 120, h: 100 };
    let e_sharp = sharp.img.hf_gradient_energy(&roi);
    let e_blur = blur.img.hf_gradient_energy(&roi);
    assert_visual(
        "oof_dither_wave_blurs",
        e_blur < e_sharp * 0.85,
        &blur.img,
        Some(&sharp.img),
        format!("out-of-focus DitherWaveCard did not blur: sharp={e_sharp:.4}, blur={e_blur:.4}"),
    );
}

#[test]
fn soft_shadow_alpha_gate_does_not_overwrite_bg_coc() {
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    set_cam_bokeh(&stage, 2.0, 1000.0, CameraBokeh::default().max_radius(48.0));
    let bg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1E40AF")))
        .size(2200.0, 1000.0)
        .pos(0.0, 0.0, -520.0);
    let translucent = UiCard::new(ui::box_().full_size().bg(Color::rgba(0, 0, 0, 0.18)))
        .size(400.0, 260.0)
        .pos(0.0, 0.0, 0.0);
    stage.add(bg);
    stage.add(translucent);

    let f = render_oracle(320, 180, &mut stage, 0.0);
    let coc = f.coc.as_ref().expect("CoC buffer expected");
    let center = Roi::Rect {
        x: coc.w / 2 - 10,
        y: coc.h / 2 - 10,
        w: 20,
        h: 20,
    };
    let c = coc.mean_channel(&center, 0).abs();
    assert_visual(
        "soft_alpha_preserves_bg_coc",
        c > 4.0,
        &f.img,
        None,
        format!("18% alpha quad overwrote defocused bg CoC to {c:.2}"),
    );
}

#[test]
fn opaque_card_interior_writes_focal_coc_zero() {
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    set_cam_bokeh(&stage, 2.0, 1000.0, CameraBokeh::default().max_radius(48.0));
    let bg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1E40AF")))
        .size(2200.0, 1000.0)
        .pos(0.0, 0.0, -520.0);
    let fg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#F97316")))
        .size(420.0, 260.0)
        .pos(0.0, 0.0, 0.0);
    stage.add(bg);
    stage.add(fg);

    let f = render_oracle(320, 180, &mut stage, 0.0);
    let coc = f.coc.as_ref().expect("CoC buffer expected");
    let center = Roi::Rect {
        x: coc.w / 2 - 10,
        y: coc.h / 2 - 8,
        w: 20,
        h: 16,
    };
    let c = coc.mean_channel(&center, 0).abs();
    assert_visual(
        "opaque_focal_card_coc_zero",
        c < 1.0,
        &f.img,
        None,
        format!("opaque focal card CoC too large: {c:.2}"),
    );
}

#[test]
fn near_field_bokeh_on_white_bg_no_black_fringe() {
    let mut stage = Stage::new().bg(Color::WHITE);
    set_cam_bokeh(&stage, 2.2, 1000.0, CameraBokeh::default().max_radius(56.0));
    let fg = UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::from_hex("#F97316")))
        .size(160.0, 160.0)
        .pos(0.0, 0.0, 380.0);
    stage.add(fg);

    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.bokeh_ran);
    let stats = f.img.stats(&Roi::Full);
    assert_visual(
        "near_field_bokeh_white_bg_no_black_fringe",
        stats.min_luma > 0.35,
        &f.img,
        None,
        format!(
            "near-field bokeh on white bg produced dark fringe! min_luma={:.3}",
            stats.min_luma
        ),
    );
}

#[test]
fn near_field_bokeh_on_cream_bg_no_black_fringe() {
    let mut stage = Stage::new().bg(Color::from_hex("#FAF9F6"));
    set_cam_bokeh(&stage, 2.2, 1000.0, CameraBokeh::default().max_radius(56.0));
    let fg = UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::from_hex("#38BDF8")))
        .size(160.0, 160.0)
        .pos(0.0, 0.0, 380.0);
    stage.add(fg);

    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    let stats = f.img.stats(&Roi::Full);
    assert_visual(
        "near_field_bokeh_cream_bg_no_black_fringe",
        stats.min_luma > 0.40,
        &f.img,
        None,
        format!(
            "near-field bokeh on cream bg produced dark fringe! min_luma={:.3}",
            stats.min_luma
        ),
    );
}

#[test]
fn near_vs_far_bokeh_signed_coc_polarity() {
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    set_cam_bokeh(&stage, 2.0, 1000.0, CameraBokeh::default().max_radius(52.0));
    let near = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#F97316")))
        .size(260.0, 260.0)
        .pos(-260.0, 0.0, 320.0);
    let far = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#38BDF8")))
        .size(460.0, 460.0)
        .pos(340.0, 0.0, -480.0);
    stage.add(near);
    stage.add(far);

    let f = render_oracle(320, 180, &mut stage, 0.0);
    let coc = f.coc.as_ref().expect("CoC buffer expected");
    let near_box = f.img.centroid_and_bbox(|p| p[0] > 180 && p[2] < 80).expect("near orange visible");
    let far_box = f.img.centroid_and_bbox(|p| p[2] > 170 && p[0] < 100).expect("far cyan visible");
    let sx = coc.w as f32 / 320.0;
    let sy = coc.h as f32 / 180.0;
    let left_coc = coc.mean_channel(
        &Roi::Rect {
            x: (near_box.cx * sx - 6.0).max(0.0) as u32,
            y: (near_box.cy * sy - 6.0).max(0.0) as u32,
            w: 12,
            h: 12,
        },
        0,
    );
    let right_coc = coc.mean_channel(
        &Roi::Rect {
            x: (far_box.cx * sx - 6.0).max(0.0) as u32,
            y: (far_box.cy * sy - 6.0).max(0.0) as u32,
            w: 12,
            h: 12,
        },
        0,
    );
    assert_visual(
        "near_vs_far_coc_polarity",
        left_coc < -2.0 && right_coc > 2.0,
        &f.img,
        None,
        format!("CoC sign polarity wrong: near={left_coc:.2} (< -2), far={right_coc:.2} (> +2)"),
    );
}

#[test]
fn extreme_emissive_12_highlight_gain_5_all_finite_no_nan_holes() {
    let mut stage = Stage::new().bg(Color::from_hex("#050508"));
    set_cam_bokeh(
        &stage,
        2.4,
        1000.0,
        CameraBokeh::default().highlights(5.0, 0.25).max_radius(64.0),
    );
    let disc = UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::WHITE))
        .size(160.0, 160.0)
        .pos(0.0, 0.0, -480.0)
        .emissive(12.0);
    stage.add(disc);
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite(), "HDR float buffer contained NaN or +Inf!");
    let center = f.img.stats(&Roi::Rect { x: 156, y: 86, w: 8, h: 8 });
    assert_visual(
        "extreme_emissive_no_nan_black_holes",
        center.min_luma > 0.45,
        &f.img,
        None,
        format!("f16 overflow created NaN black hole in bokeh core: min_luma={:.3}", center.min_luma),
    );
}

#[test]
fn extreme_emissive_50_with_spatial_glass_look_all_finite() {
    let bokeh = CameraBokeh::default().highlights(4.0, 0.3).max_radius(56.0);
    let mut stage = point_light_stage(-460.0, Color::from_hex("#050508"), 50.0, 2.2, 1000.0, bokeh)
        .set_look(SpatialGlassLook::new().bloom(1.2, 0.5, 1.4));
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite(), "HDR buffer non-finite under SpatialGlassLook");
    let center = f.img.stats(&Roi::Rect { x: 152, y: 82, w: 16, h: 16 });
    assert_visual(
        "extreme_emissive_spatial_glass_finite",
        center.min_luma > 0.40,
        &f.img,
        None,
        format!("SpatialGlassLook NaN hole: min_luma={:.3}", center.min_luma),
    );
}

#[test]
fn extreme_emissive_50_with_macro_screen_look_all_finite() {
    let bokeh = CameraBokeh::default().highlights(4.0, 0.3).max_radius(56.0);
    let mut stage = point_light_stage(-460.0, Color::from_hex("#050508"), 50.0, 2.2, 1000.0, bokeh)
        .set_look(MacroScreenLook::new().bloom(1.2, 0.4, 1.5));
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite(), "HDR buffer non-finite under MacroScreenLook");
    let center = f.img.stats(&Roi::Rect { x: 152, y: 82, w: 16, h: 16 });
    assert_visual(
        "extreme_emissive_macro_screen_finite",
        center.min_luma > 0.35,
        &f.img,
        None,
        format!("MacroScreenLook NaN hole: min_luma={:.3}", center.min_luma),
    );
}

#[test]
fn aperture_zero_skips_bokeh_pass() {
    let mut stage = point_light_stage(
        -500.0,
        Color::from_hex("#09090B"),
        2.0,
        0.0,
        1000.0,
        CameraBokeh::default(),
    );
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(!f.bokeh_ran, "aperture=0 must skip bokeh pass");
}

fn striped_ui(stripe_w: f32, stripe_h: f32, count: usize) -> UiNode {
    let mut children = Vec::with_capacity(count);
    for i in 0..count {
        let c = if i % 2 == 0 { Color::WHITE } else { Color::BLACK };
        children.push(ui::box_().width(stripe_w).height(stripe_h).bg(c));
    }
    ui::row().children(children).full_size().center()
}

#[test]
fn aperture_monotonic_blur_increases_with_aperture() {
    let mut energies = Vec::new();
    let roi = Roi::Rect { x: 100, y: 30, w: 120, h: 120 };
    for ap in [0.0, 1.4, 2.8, 4.4] {
        let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
        set_cam_bokeh(&stage, ap, 1000.0, CameraBokeh::default().max_radius(72.0));
        let card = UiCard::new(striped_ui(96.0, 360.0, 5))
            .size(480.0, 360.0)
            .pos(0.0, 0.0, -520.0);
        stage.add(card);
        let img = render_rgba(320, 180, &mut stage, 0.0);
        energies.push(img.hf_l2_gradient_energy(&roi));
    }
    assert!(
        energies[0] > energies[1] && energies[1] > energies[2] && energies[2] > energies[3],
        "HF L2 gradient energy must decrease monotonically with aperture: {energies:?}"
    );
}

#[test]
fn hex_6_blades_differs_from_circular_iris() {
    let mut s_circ = point_light_stage(
        -560.0,
        Color::from_hex("#050508"),
        4.0,
        2.8,
        1000.0,
        CameraBokeh::default().blades(0).max_radius(64.0),
    );
    let mut s_hex = point_light_stage(
        -560.0,
        Color::from_hex("#050508"),
        4.0,
        2.8,
        1000.0,
        CameraBokeh::default().blades(6).max_radius(64.0),
    );
    let circ = render_rgba(320, 180, &mut s_circ, 0.0);
    let hex = render_rgba(320, 180, &mut s_hex, 0.0);
    let d = circ.diff(&hex, &Roi::Rect { x: 110, y: 40, w: 100, h: 100 });
    assert_visual(
        "hex_6_blades_differs_from_circle",
        d.max_abs_rgb >= 8,
        &hex,
        Some(&circ),
        format!("6-blade iris indistinguishable from circular iris: max_abs_rgb={}", d.max_abs_rgb),
    );
}

macro_rules! iris_blade_test {
    ($name:ident, $blades:expr) => {
        #[test]
        fn $name() {
            let mut stage = point_light_stage(
                -540.0,
                Color::from_hex("#050508"),
                3.5,
                2.6,
                1000.0,
                CameraBokeh::default().blades($blades).max_radius(56.0),
            );
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite());
            assert!(f.bokeh_ran);
            let st = f.img.stats(&Roi::Rect { x: 120, y: 50, w: 80, h: 80 });
            assert_visual(
                stringify!($name),
                st.max_luma > 0.20,
                &f.img,
                None,
                format!("blades={} rendered dark/empty: max_luma={:.3}", $blades, st.max_luma),
            );
        }
    };
}

iris_blade_test!(iris_blades_5_finite, 5);
iris_blade_test!(iris_blades_7_finite, 7);
iris_blade_test!(iris_blades_8_finite, 8);
iris_blade_test!(iris_blades_9_finite, 9);

#[test]
fn anamorphic_squeeze_stretches_bokeh_horizontally() {
    // In `bokeh_gather_compute.wgsl`, `squeeze = 1.0 / anamorphic` scales `offset.x`,
    // so `anamorphic > 1.0` stretches the bokeh ellipse horizontally (`w / h` increases).
    let measure_aspect = |ana: f32| {
        let mut stage = point_light_stage(
            -560.0,
            Color::from_hex("#050508"),
            4.0,
            2.8,
            1000.0,
            CameraBokeh::default().anamorphic(ana).max_radius(64.0),
        );
        let img = render_rgba(320, 180, &mut stage, 0.0);
        let g = img
            .centroid_and_bbox(|p| p[0] > 40 || p[1] > 40 || p[2] > 40)
            .expect("bokeh disc visible");
        (g.width() as f32 / g.height().max(1) as f32, img)
    };
    let (r1, img1) = measure_aspect(1.0);
    let (r2, img2) = measure_aspect(1.85);
    assert_visual(
        "anamorphic_horizontal_stretch",
        r2 > r1 + 0.20,
        &img2,
        Some(&img1),
        format!("anamorphic(1.85) did not stretch bokeh horizontally: w/h(1.0)={r1:.2}, w/h(1.85)={r2:.2}"),
    );
}

#[test]
fn cats_eye_vignettes_corner_bokeh() {
    let render_corner = |ce: f32| {
        let mut stage = Stage::new().bg(Color::from_hex("#050508"));
        set_cam_bokeh(
            &stage,
            2.8,
            1000.0,
            CameraBokeh::default().cats_eye(ce).max_radius(60.0),
        );
        let dot = UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::WHITE))
            .size(72.0, 72.0)
            .pos(680.0, 340.0, -540.0)
            .emissive(4.5);
        stage.add(dot);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = render_corner(0.0);
    let b = render_corner(0.9);
    let d = a.diff(&b, &Roi::Rect { x: 180, y: 0, w: 140, h: 100 });
    assert_visual(
        "cats_eye_corner_effect",
        d.max_abs_rgb >= 6,
        &b,
        Some(&a),
        format!("cats_eye(0.9) had no measurable effect in corner: max_abs_rgb={}", d.max_abs_rgb),
    );
}

#[test]
fn rim_brightens_bokeh_disc_edge() {
    let render_rim = |rim: f32| {
        let mut stage = point_light_stage(
            -560.0,
            Color::from_hex("#050508"),
            3.5,
            2.8,
            1000.0,
            CameraBokeh::default().rim(rim).max_radius(60.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = render_rim(0.0);
    let b = render_rim(0.95);
    let d = a.diff(&b, &Roi::Rect { x: 115, y: 45, w: 90, h: 90 });
    assert_visual(
        "bokeh_rim_diff",
        d.max_abs_rgb >= 6,
        &b,
        Some(&a),
        format!("bokeh rim(0.95) indistinguishable from rim(0.0): max_abs_rgb={}", d.max_abs_rgb),
    );
}

#[test]
fn chromatic_loca_adds_color_fringing_to_white_bokeh() {
    let render_ca = |ca: f32| {
        let mut stage = point_light_stage(
            -560.0,
            Color::from_hex("#050508"),
            3.5,
            2.8,
            1000.0,
            CameraBokeh::default().chromatic(ca).max_radius(60.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = render_ca(0.0);
    let b = render_ca(0.9);
    let roi = Roi::Rect { x: 110, y: 40, w: 100, h: 100 };
    let ca_a = a.stats(&roi).mean_chroma;
    let ca_b = b.stats(&roi).mean_chroma;
    assert_visual(
        "chromatic_loca_adds_chroma",
        ca_b > ca_a + 0.003,
        &b,
        Some(&a),
        format!("chromatic LoCA did not increase chroma: ca(0)={ca_a:.4}, ca(0.9)={ca_b:.4}"),
    );
}

#[test]
fn rack_focus_sweep_inverts_front_and_back_sharpness() {
    let render_focus = |focus_dist: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
        set_cam_bokeh(&stage, 2.8, focus_dist, CameraBokeh::default().max_radius(60.0));
        let front = UiCard::new(striped_ui(52.0, 260.0, 5))
            .size(260.0, 260.0)
            .pos(-240.0, 0.0, 260.0);
        let back = UiCard::new(striped_ui(76.0, 380.0, 5))
            .size(380.0, 380.0)
            .pos(340.0, 0.0, -460.0);
        stage.add(front);
        stage.add(back);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let left_roi = Roi::Rect { x: 20, y: 30, w: 120, h: 120 };
    let right_roi = Roi::Rect { x: 180, y: 30, w: 120, h: 120 };
    // Camera is at z=1000 -> front (z=260) is at dist 740, back (z=-460) is at dist 1460.
    let f_front = render_focus(740.0);
    let f_back = render_focus(1460.0);
    let front_at_front = f_front.hf_l2_gradient_energy(&left_roi);
    let front_at_back = f_back.hf_l2_gradient_energy(&left_roi);
    let back_at_front = f_front.hf_l2_gradient_energy(&right_roi);
    let back_at_back = f_back.hf_l2_gradient_energy(&right_roi);
    assert_visual(
        "rack_focus_inverts_sharpness",
        front_at_front > front_at_back * 1.25 && back_at_back > back_at_front * 1.25,
        &f_back,
        Some(&f_front),
        format!(
            "rack focus did not invert sharpness: front({front_at_front:.4} vs {front_at_back:.4}), back({back_at_front:.4} vs {back_at_back:.4})"
        ),
    );
}

#[test]
fn focus_on_node_tracks_target_coc_zero() {
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    stage.camera.set_aperture(2.2);
    stage.camera.set_bokeh(CameraBokeh::default().max_radius(48.0));
    let bg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1E3A8A")))
        .size(2600.0, 1500.0)
        .pos(0.0, 0.0, -520.0);
    let target = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#F97316")))
        .size(360.0, 240.0)
        .pos(0.0, 0.0, 260.0);
    stage.camera.focus_on_node(&target);
    stage.add(bg);
    stage.add(target);

    let f = render_oracle(320, 180, &mut stage, 0.0);
    let coc = f.coc.as_ref().expect("CoC buffer expected");
    let center = coc
        .mean_channel(
            &Roi::Rect {
                x: coc.w / 2 - 8,
                y: coc.h / 2 - 8,
                w: 16,
                h: 16,
            },
            0,
        )
        .abs();
    assert_visual(
        "focus_on_node_tracks_target",
        center < 1.2,
        &f.img,
        None,
        format!("focus_on_node target CoC not near 0: {center:.2}"),
    );
}

#[test]
fn max_radius_caps_blur_extent() {
    let render_mr = |mr: f32| {
        let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
        set_cam_bokeh(&stage, 3.2, 1000.0, CameraBokeh::default().max_radius(mr));
        let card = UiCard::new(striped_ui(60.0, 320.0, 3))
            .size(420.0, 320.0)
            .pos(0.0, 0.0, -560.0);
        stage.add(card);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let small = render_mr(10.0);
    let large = render_mr(90.0);
    let roi = Roi::Rect { x: 110, y: 40, w: 100, h: 100 };
    assert_visual(
        "max_radius_caps_blur",
        small.hf_gradient_energy(&roi) > large.hf_gradient_energy(&roi) * 1.15,
        &large,
        Some(&small),
        format!(
            "max_radius cap ineffective: small={:.4}, large={:.4}",
            small.hf_gradient_energy(&roi),
            large.hf_gradient_energy(&roi)
        ),
    );
}

#[test]
fn bokeh_with_transparent_stage_bg_all_finite() {
    let mut stage = point_light_stage(
        -460.0,
        Color::TRANSPARENT,
        3.0,
        2.2,
        1000.0,
        CameraBokeh::default().max_radius(48.0),
    );
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.bokeh_ran);
}

#[test]
fn bokeh_highlight_gain_boosts_specular_bokeh_luma() {
    let render_hg = |gain: f32| {
        let mut stage = point_light_stage(
            -540.0,
            Color::from_hex("#050508"),
            3.5,
            2.6,
            1000.0,
            CameraBokeh::default().highlights(gain, 0.35).max_radius(56.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let low = render_hg(0.0);
    let high = render_hg(3.5);
    let roi = Roi::Rect { x: 115, y: 45, w: 90, h: 90 };
    assert_visual(
        "bokeh_highlight_gain_boosts_luma",
        high.stats(&roi).mean_luma > low.stats(&roi).mean_luma + 0.004,
        &high,
        Some(&low),
        format!(
            "highlight_gain(3.5) did not boost bokeh luma: low={:.4}, high={:.4}",
            low.stats(&roi).mean_luma,
            high.stats(&roi).mean_luma
        ),
    );
}

#[test]
fn far_bokeh_occluded_by_focal_transparent_uicard_headline() {
    // Regression for independent video-critic Blocker #1: bright emissive background
    // bokeh discs at z=-500 must NOT bleed on top of crisp white in-focus foreground
    // `UiCard` headlines (`z=+16`, transparent card background).
    let mut stage = Stage::new().bg(Color::from_hex("#06122E"));
    set_cam_bokeh(&stage, 2.2, 1000.0, CameraBokeh::default().max_radius(56.0));
    // Giant bright green emissive bokeh emitter directly behind the headline center.
    let bg_emitter = UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::from_hex("#10B981")))
        .size(220.0, 220.0)
        .pos(0.0, 0.0, -520.0)
        .emissive(5.0);
    // Transparent-bg UiCard with a solid pure-white headline bar right at the focal plane.
    let headline = UiCard::new(
        ui::col()
            .full_size()
            .center()
            .child(
                ui::box_()
                    .width(680.0)
                    .height(64.0)
                    .bg(Color::WHITE),
            ),
    )
    .size(960.0, 220.0)
    .pos(0.0, 0.0, 0.0)
    .render_order(18);
    stage.add(bg_emitter);
    stage.add(headline);

    let f = render_oracle(480, 270, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.bokeh_ran);
    // Strictly inside the white foreground bar (center 160x10px): must remain pure white
    // with near-zero green chromatic tint from the background bokeh emitter behind it!
    let bar = f.img.stats(&Roi::Rect {
        x: 160,
        y: 130,
        w: 160,
        h: 10,
    });
    assert_visual(
        "far_bokeh_occluded_by_focal_headline",
        bar.mean_chroma < 0.04 && bar.mean_luma > 0.90,
        &f.img,
        None,
        format!(
            "background green bokeh bled ON TOP OF focal white headline: mean_chroma={:.4}, mean_luma={:.3}, rgba={:?}",
            bar.mean_chroma, bar.mean_luma, bar.mean_rgba
        ),
    );
}

#[test]
fn far_bokeh_occluded_by_focal_dark_card_interior() {
    // Bright cyan bokeh light directly behind an opaque dark navy card at focus must NOT
    // bleed cyan light through the card's front face.
    let mut stage = Stage::new().bg(Color::from_hex("#050914"));
    set_cam_bokeh(&stage, 2.2, 1000.0, CameraBokeh::default().max_radius(56.0));
    let bg_dot = UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::from_hex("#22D3EE")))
        .size(260.0, 260.0)
        .pos(0.0, 0.0, -520.0)
        .emissive(5.5);
    let fg_card = UiCard::new(
        ui::box_()
            .full_size()
            .radius(24.0)
            .bg(Color::from_hex("#0B1222")),
    )
    .size(560.0, 360.0)
    .pos(0.0, 0.0, 0.0)
    .render_order(16);
    stage.add(bg_dot);
    stage.add(fg_card);

    let f = render_oracle(480, 270, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.bokeh_ran);
    let interior = f.img.stats(&Roi::Rect {
        x: 200,
        y: 105,
        w: 80,
        h: 60,
    });
    assert_visual(
        "far_bokeh_occluded_by_focal_dark_card",
        interior.max_luma < 0.14 && interior.mean_rgba[1] < 45.0,
        &f.img,
        None,
        format!(
            "background cyan bokeh bled through opaque dark focal card: max_luma={:.3}, rgba={:?}",
            interior.max_luma, interior.mean_rgba
        ),
    );
}
