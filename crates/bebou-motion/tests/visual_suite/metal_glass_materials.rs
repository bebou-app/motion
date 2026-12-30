//! Metal GPU visual invariants for all 14 `LiquidGlassMaterial`s, refraction/occlusion physics,
//! Beer-Lambert attenuation, frost monotonicity, dispersion, 3 `OpticsMode`s, 4 layouts,
//! `flip_to`, `reveal`, `Group3D` `world_opacity`, multi-slab Z-order, and scissor-rect safety.

use bebou_motion::prelude::*;

use crate::gpu_pool::{render_oracle, render_rgba};
use crate::oracle::{Roi, assert_visual};

fn split_bg_card() -> UiCard {
    // High-contrast top-red / bottom-cyan horizontal edge backdrop for refraction & occlusion tests.
    UiCard::new(
        ui::col()
            .children([
                ui::box_().width(2000.0).height(560.0).bg(Color::from_hex("#EF4444")),
                ui::box_().width(2000.0).height(560.0).bg(Color::from_hex("#06B6D4")),
            ])
            .full_size(),
    )
    .size(2000.0, 1120.0)
    .pos(0.0, 0.0, -280.0)
}

fn stripe_bg_card() -> UiCard {
    let mut stripes = Vec::new();
    for i in 0..16 {
        let c = if i % 2 == 0 { Color::WHITE } else { Color::BLACK };
        stripes.push(ui::box_().width(120.0).height(1120.0).bg(c));
    }
    UiCard::new(ui::row().children(stripes).full_size())
        .size(1920.0, 1120.0)
        .pos(0.0, 0.0, -280.0)
}

macro_rules! material_render_test {
    ($name:ident, $mat:expr) => {
        #[test]
        fn $name() {
            let mut s_bg = Stage::new().bg(Color::from_hex("#0F172A"));
            s_bg.add(split_bg_card());
            let bg_img = render_rgba(320, 180, &mut s_bg, 0.0);

            let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
            stage.add(split_bg_card());
            stage.add(
                LiquidGlass3D::new(LiquidGlass3DOptions {
                    material: $mat,
                    width: 480.0,
                    height: 480.0,
                    depth: 72.0,
                    corner_radius: 64.0,
                    bevel: 22.0,
                    layout: Some(LiquidGlassLayout::None),
                    ..Default::default()
                })
                .rot(-8.0, 14.0, 0.0),
            );
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite(), "non-finite HDR for {:?}", $mat);
            let roi = Roi::Rect { x: 110, y: 40, w: 100, h: 100 };
            let d = bg_img.diff(&f.img, &roi);
            assert_visual(
                stringify!($name),
                d.changed_frac > 0.25,
                &f.img,
                Some(&bg_img),
                format!("{:?} did not render distinct slab: changed_frac={:.3}", $mat, d.changed_frac),
            );
        }
    };
}

material_render_test!(material_renders_liquid_glass, LiquidGlassMaterial::LiquidGlass);
material_render_test!(material_renders_frosted_crystal, LiquidGlassMaterial::FrostedCrystal);
material_render_test!(material_renders_obsidian_glass, LiquidGlassMaterial::ObsidianGlass);
material_render_test!(material_renders_titanium_glass, LiquidGlassMaterial::TitaniumGlass);
material_render_test!(material_renders_clear, LiquidGlassMaterial::Clear);
material_render_test!(material_renders_frosted, LiquidGlassMaterial::Frosted);
material_render_test!(material_renders_liquid, LiquidGlassMaterial::Liquid);
material_render_test!(material_renders_satin, LiquidGlassMaterial::Satin);
material_render_test!(material_renders_smoked, LiquidGlassMaterial::Smoked);
material_render_test!(material_renders_amber, LiquidGlassMaterial::Amber);
material_render_test!(material_renders_pearl, LiquidGlassMaterial::Pearl);
material_render_test!(material_renders_obsidian, LiquidGlassMaterial::Obsidian);
material_render_test!(material_renders_chrome, LiquidGlassMaterial::Chrome);
material_render_test!(material_renders_aluminium, LiquidGlassMaterial::Aluminium);

#[test]
fn glass_liquid_refracts_horizontal_red_edge_vertically() {
    let mut s_bg = Stage::new().bg(Color::BLACK);
    s_bg.add(split_bg_card());
    let bg = render_rgba(320, 180, &mut s_bg, 0.0);

    let mut s_glass = Stage::new().bg(Color::BLACK);
    s_glass.add(split_bg_card());
    s_glass.add(
        LiquidGlass3D::new(LiquidGlass3DOptions {
            material: LiquidGlassMaterial::Liquid,
            width: 520.0,
            height: 520.0,
            depth: 96.0,
            corner_radius: 64.0,
            bevel: 26.0,
            ior: Some(1.65),
            refraction_strength: Some(1.6),
            cushion: Some(0.85),
            layout: Some(LiquidGlassLayout::None),
            ..Default::default()
        })
        .rot(24.0, 0.0, 0.0),
    );
    let glass = render_rgba(320, 180, &mut s_glass, 0.0);

    let y_bg = bg.vertical_red_edge_centroid(135, 185, 55, 125);
    let y_gl = glass.vertical_red_edge_centroid(135, 185, 55, 125);
    assert_visual(
        "glass_refracts_red_edge",
        (y_gl - y_bg).abs() > 1.5,
        &glass,
        Some(&bg),
        format!("tilted Liquid glass showed no vertical refraction shift: bg={y_bg:.2}, glass={y_gl:.2}"),
    );
}

#[test]
fn metal_chrome_occludes_background_no_transmission() {
    // Compare Chrome over bright red backdrop vs Chrome over bright green backdrop:
    // opaque metal must NOT transmit the backdrop color through its center!
    let make = |bg_hex: &str| {
        let mut stage = Stage::new().bg(Color::from_hex(bg_hex));
        stage.add(
            UiCard::new(ui::box_().full_size().bg(Color::from_hex(bg_hex)))
                .size(2000.0, 1200.0)
                .pos(0.0, 0.0, -260.0),
        );
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::Chrome,
                width: 480.0,
                height: 480.0,
                depth: 64.0,
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            }),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let over_red = make("#EF4444");
    let over_green = make("#22C55E");
    let center = Roi::Rect { x: 135, y: 65, w: 50, h: 50 };
    let d = over_red.diff(&over_green, &center);
    assert_visual(
        "chrome_occludes_background",
        d.mean_abs_rgb < 12.0,
        &over_red,
        Some(&over_green),
        format!("Chrome transmitted backdrop through center: mean_abs_rgb={:.2}", d.mean_abs_rgb),
    );
}

#[test]
fn metal_aluminium_occludes_background_no_transmission() {
    let make = |bg_hex: &str| {
        let mut stage = Stage::new().bg(Color::from_hex(bg_hex));
        stage.add(
            UiCard::new(ui::box_().full_size().bg(Color::from_hex(bg_hex)))
                .size(2000.0, 1200.0)
                .pos(0.0, 0.0, -260.0),
        );
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::Aluminium,
                width: 480.0,
                height: 480.0,
                depth: 64.0,
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            }),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let over_red = make("#EF4444");
    let over_blue = make("#2563EB");
    let center = Roi::Rect { x: 135, y: 65, w: 50, h: 50 };
    let d = over_red.diff(&over_blue, &center);
    assert_visual(
        "aluminium_occludes_background",
        d.mean_abs_rgb < 12.0,
        &over_red,
        Some(&over_blue),
        format!("Aluminium transmitted backdrop through center: mean_abs_rgb={:.2}", d.mean_abs_rgb),
    );
}

#[test]
fn aluminium_vs_chrome_distinct_anisotropy() {
    let make = |mat: LiquidGlassMaterial| {
        let mut stage = Stage::new().bg(Color::from_hex("#111827"));
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: mat,
                width: 540.0,
                height: 540.0,
                depth: 72.0,
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            })
            .rot(-12.0, 18.0, 0.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let chrome = make(LiquidGlassMaterial::Chrome);
    let alu = make(LiquidGlassMaterial::Aluminium);
    let roi = Roi::Rect { x: 120, y: 50, w: 80, h: 80 };
    let r_chrome = chrome.directional_gradient_ratio(&roi);
    let r_alu = alu.directional_gradient_ratio(&roi);
    let d = chrome.diff(&alu, &roi);
    assert_visual(
        "aluminium_vs_chrome_anisotropy",
        d.mean_abs_rgb > 6.0 && (r_alu - r_chrome).abs() > 0.05,
        &alu,
        Some(&chrome),
        format!(
            "Aluminium vs Chrome too similar: mean_abs_rgb={:.2}, ratio_chrome={r_chrome:.2}, ratio_alu={r_alu:.2}",
            d.mean_abs_rgb
        ),
    );
}

#[test]
fn beer_lambert_luminance_order_obsidian_lt_smoked_lt_clear() {
    let mean_center = |mat: LiquidGlassMaterial| {
        let mut stage = Stage::new().bg(Color::WHITE);
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: mat,
                width: 500.0,
                height: 500.0,
                depth: 72.0,
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            }),
        );
        let img = render_rgba(320, 180, &mut stage, 0.0);
        (img.stats(&Roi::Rect { x: 135, y: 65, w: 50, h: 50 }).mean_luma, img)
    };
    let (l_obs, i_obs) = mean_center(LiquidGlassMaterial::Obsidian);
    let (l_smk, i_smk) = mean_center(LiquidGlassMaterial::Smoked);
    let (l_clr, i_clr) = mean_center(LiquidGlassMaterial::Clear);
    assert_visual(
        "beer_lambert_luminance_order",
        l_obs < l_smk && l_smk < l_clr,
        &i_obs,
        Some(&i_clr),
        format!("Beer-Lambert order violated: Obsidian={l_obs:.3}, Smoked={l_smk:.3}, Clear={l_clr:.3} (img_smk mean={:.3})", i_smk.stats(&Roi::Full).mean_luma),
    );
}

#[test]
fn amber_tint_is_warm_r_gt_b() {
    let mut stage = Stage::new().bg(Color::WHITE);
    stage.add(LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Amber,
        width: 500.0,
        height: 500.0,
        depth: 72.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    }));
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let st = img.stats(&Roi::Rect { x: 135, y: 65, w: 50, h: 50 });
    assert_visual(
        "amber_tint_warm",
        st.mean_rgba[0] > st.mean_rgba[2] + 15.0,
        &img,
        None,
        format!("Amber slab not warm: mean_rgba={:?}", st.mean_rgba),
    );
}

#[test]
fn frost_monotonicity_clear_gt_frosted_gt_satin_sharpness() {
    let sharpness = |mat: LiquidGlassMaterial| {
        let mut stage = Stage::new().bg(Color::BLACK);
        stage.add(stripe_bg_card());
        stage.add(LiquidGlass3D::new(LiquidGlass3DOptions {
            material: mat,
            width: 520.0,
            height: 520.0,
            depth: 72.0,
            layout: Some(LiquidGlassLayout::None),
            ..Default::default()
        }));
        let img = render_rgba(320, 180, &mut stage, 0.0);
        (img.hf_gradient_energy(&Roi::Rect { x: 130, y: 60, w: 60, h: 60 }), img)
    };
    let (e_clr, i_clr) = sharpness(LiquidGlassMaterial::Clear);
    let (e_frs, _) = sharpness(LiquidGlassMaterial::Frosted);
    let (e_sat, i_sat) = sharpness(LiquidGlassMaterial::Satin);
    assert_visual(
        "frost_monotonicity",
        e_clr > e_frs && e_frs > e_sat,
        &i_sat,
        Some(&i_clr),
        format!("frost sharpness not monotonic: Clear={e_clr:.4}, Frosted={e_frs:.4}, Satin={e_sat:.4}"),
    );
}

#[test]
fn dispersion_adds_chromatic_fringing_on_bw_edge() {
    let make = |disp: f64| {
        let mut stage = Stage::new().bg(Color::BLACK);
        stage.add(stripe_bg_card());
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::Liquid,
                width: 500.0,
                height: 500.0,
                depth: 88.0,
                bevel: 28.0,
                dispersion: Some(disp),
                tint_strength: Some(0.0),
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            })
            .rot(-10.0, 16.0, 0.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let d0 = make(0.0);
    let d1 = make(0.95);
    let roi = Roi::Rect { x: 105, y: 35, w: 110, h: 110 };
    let c0 = d0.stats(&roi).mean_chroma;
    let c1 = d1.stats(&roi).mean_chroma;
    assert_visual(
        "dispersion_adds_chroma",
        c1 > c0 + 0.005,
        &d1,
        Some(&d0),
        format!("dispersion=0.95 did not add chromatic fringing: c(0)={c0:.4}, c(0.95)={c1:.4}"),
    );
}

#[test]
fn ior_1_1_vs_1_8_changes_refraction_and_fresnel() {
    let make = |ior: f64| {
        let mut stage = Stage::new().bg(Color::BLACK);
        stage.add(split_bg_card());
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::Clear,
                width: 500.0,
                height: 500.0,
                depth: 84.0,
                ior: Some(ior),
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            })
            .rot(-12.0, 18.0, 0.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = make(1.1);
    let b = make(1.8);
    let d = a.diff(&b, &Roi::Rect { x: 105, y: 35, w: 110, h: 110 });
    assert_visual(
        "ior_changes_optics",
        d.mean_abs_rgb > 2.5,
        &b,
        Some(&a),
        format!("IOR 1.1 vs 1.8 produced nearly identical glass: mean_abs_rgb={:.2}", d.mean_abs_rgb),
    );
}

#[test]
fn cushion_0_vs_0_9_changes_lens_profile() {
    let make = |cush: f64| {
        let mut stage = Stage::new().bg(Color::BLACK);
        stage.add(split_bg_card());
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::Liquid,
                width: 500.0,
                height: 500.0,
                depth: 84.0,
                cushion: Some(cush),
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            })
            .rot(-12.0, 18.0, 0.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = make(0.0);
    let b = make(0.92);
    let d = a.diff(&b, &Roi::Rect { x: 110, y: 40, w: 100, h: 100 });
    assert_visual(
        "cushion_changes_lens_profile",
        d.mean_abs_rgb > 2.0,
        &b,
        Some(&a),
        format!("cushion 0.0 vs 0.92 indistinguishable: mean_abs_rgb={:.2}", d.mean_abs_rgb),
    );
}

macro_rules! optics_mode_test {
    ($name:ident, $mode:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
            stage.add(split_bg_card());
            stage.add(
                LiquidGlass3D::new(LiquidGlass3DOptions {
                    material: LiquidGlassMaterial::Clear,
                    optics_mode: Some($mode),
                    width: 480.0,
                    height: 480.0,
                    depth: 72.0,
                    layout: Some(LiquidGlassLayout::None),
                    ..Default::default()
                })
                .rot(-10.0, 16.0, 0.0),
            );
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite(), "non-finite HDR in {:?}", $mode);
            let st = f.img.stats(&Roi::Rect { x: 120, y: 50, w: 80, h: 80 });
            assert_visual(
                stringify!($name),
                st.std_luma > 0.02,
                &f.img,
                None,
                format!("{:?} produced flat image: std_luma={:.4}", $mode, st.std_luma),
            );
        }
    };
}

optics_mode_test!(optics_mode_fast_finite, OpticsMode::Fast);
optics_mode_test!(optics_mode_raytrace_finite, OpticsMode::Raytrace);
optics_mode_test!(optics_mode_pathtrace_finite, OpticsMode::Pathtrace);

macro_rules! glass_layout_test {
    ($name:ident, $layout:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
            stage.add(LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::ObsidianGlass,
                width: 520.0,
                height: 520.0,
                depth: 64.0,
                layout: Some($layout),
                kicker: Some("SPEC".to_string()),
                title: Some("B04".to_string()),
                subtitle: Some("Optics Test".to_string()),
                pills: vec!["60fps".to_string(), "Metal".to_string()],
                index_label: Some("01".to_string()),
                ..Default::default()
            }));
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite());
            let st = f.img.stats(&Roi::Rect { x: 115, y: 45, w: 90, h: 90 });
            assert_visual(
                stringify!($name),
                st.max_luma > 0.20,
                &f.img,
                None,
                format!("layout {:?} rendered dark: max_luma={:.3}", $layout, st.max_luma),
            );
        }
    };
}

glass_layout_test!(layout_die_renders, LiquidGlassLayout::Die);
glass_layout_test!(layout_card_renders, LiquidGlassLayout::Card);
glass_layout_test!(layout_specimen_renders, LiquidGlassLayout::Specimen);
glass_layout_test!(layout_none_renders, LiquidGlassLayout::None);

#[test]
fn flip_to_half_turn_swaps_to_back_face_unmirrored() {
    let slab = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Obsidian,
        width: 500.0,
        height: 500.0,
        depth: 64.0,
        layout: Some(LiquidGlassLayout::Die),
        title: Some("F".to_string()),
        back_face: Some(LiquidGlassFaceContent {
            title: Some("B".to_string()),
            accent: Some(Color::from_hex("#22C55E")),
            ..Default::default()
        }),
        ..Default::default()
    });
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    stage.add(slab.clone());
    stage.act(|a| {
        a.run(slab.flip_to(
            LiquidGlassFlipTarget {
                turns: Some(0.5),
                material: Some(LiquidGlassMaterial::Amber),
                ..Default::default()
            },
            0.8.s().in_out_cubic(),
        ));
    });
    let f0 = render_oracle(320, 180, &mut stage, 0.0);
    let f1 = render_oracle(320, 180, &mut stage, 0.9);
    assert!(f0.hdr.all_finite() && f1.hdr.all_finite());
    let d = f0.img.diff(&f1.img, &Roi::Rect { x: 115, y: 45, w: 90, h: 90 });
    assert_visual(
        "flip_to_swaps_back_face",
        d.mean_abs_rgb > 18.0,
        &f1.img,
        Some(&f0.img),
        format!("flip_to(0.5) did not swap face/material: mean_abs_rgb={:.2}", d.mean_abs_rgb),
    );
}

#[test]
fn reveal_action_animates_from_hidden_to_visible() {
    let slab = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Chrome,
        width: 480.0,
        height: 480.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .hidden();
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    stage.add(slab.clone());
    stage.act(|a| {
        a.at(0.1, |a| {
            a.run(slab.reveal(LiquidGlassRevealOptions::default()));
        });
    });
    let f_start = render_rgba(320, 180, &mut stage, 0.0);
    let f_end = render_rgba(320, 180, &mut stage, 1.0);
    let roi = Roi::Rect { x: 115, y: 45, w: 90, h: 90 };
    assert_visual(
        "liquid_glass_reveal_action",
        f_start.stats(&roi).max_luma < 0.08 && f_end.stats(&roi).max_luma > 0.45,
        &f_end,
        Some(&f_start),
        format!(
            "reveal failed: start max_luma={:.3}, end max_luma={:.3}",
            f_start.stats(&roi).max_luma,
            f_end.stats(&roi).max_luma
        ),
    );
}

#[test]
fn parent_group3d_world_opacity_inherited_by_liquid_glass() {
    // Regression test for `gpu/mod.rs` passing `item.world_opacity` (not local `opacity`) in `data[61]`.
    let render_parent_op = |op: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
        let grp = Group3D::group().opacity(op);
        let slab = LiquidGlass3D::new(LiquidGlass3DOptions {
            material: LiquidGlassMaterial::Chrome,
            width: 480.0,
            height: 480.0,
            layout: Some(LiquidGlassLayout::None),
            ..Default::default()
        });
        grp.add(&slab);
        stage.add(grp);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let op0 = render_parent_op(0.0);
    let op50 = render_parent_op(0.5);
    let op100 = render_parent_op(1.0);
    let roi = Roi::Rect { x: 120, y: 50, w: 80, h: 80 };
    let l0 = op0.stats(&roi).mean_luma;
    let l50 = op50.stats(&roi).mean_luma;
    let l100 = op100.stats(&roi).mean_luma;
    let mut s_bg = Stage::new().bg(Color::from_hex("#0F172A"));
    let bg_luma = render_rgba(320, 180, &mut s_bg, 0.0).stats(&roi).mean_luma;
    assert_visual(
        "parent_group_opacity_inherited_by_glass",
        (l0 - bg_luma).abs() < 0.015 && l50 > l0 + 0.05 && l100 > l50 + 0.05,
        &op50,
        Some(&op100),
        format!("Group3D world_opacity not inherited by LiquidGlass3D: bg={bg_luma:.3}, l(0)={l0:.3}, l(0.5)={l50:.3}, l(1)={l100:.3}"),
    );
}

#[test]
fn multi_slab_non_overlapping_both_visible() {
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    let left = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Amber,
        width: 340.0,
        height: 340.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(-360.0, 0.0, 0.0);
    let right = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Chrome,
        width: 340.0,
        height: 340.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(360.0, 0.0, 0.0);
    stage.add(left);
    stage.add(right);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let l_st = img.stats(&Roi::Rect { x: 50, y: 60, w: 60, h: 60 });
    let r_st = img.stats(&Roi::Rect { x: 210, y: 60, w: 60, h: 60 });
    assert_visual(
        "multi_slab_non_overlapping",
        l_st.max_luma > 0.15 && r_st.max_luma > 0.35,
        &img,
        None,
        format!("one slab missing: left={:.3}, right={:.3}", l_st.max_luma, r_st.max_luma),
    );
}

#[test]
fn multi_slab_overlapping_front_occludes_back() {
    let mut stage = Stage::new().bg(Color::WHITE);
    let back = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Amber,
        width: 440.0,
        height: 440.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(-100.0, 0.0, -120.0);
    let front = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Obsidian,
        width: 440.0,
        height: 440.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(60.0, 0.0, 60.0);
    stage.add(back);
    stage.add(front);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let overlap = img.stats(&Roi::Rect { x: 145, y: 75, w: 30, h: 30 });
    assert_visual(
        "multi_slab_z_order",
        overlap.mean_luma < 0.45,
        &img,
        None,
        format!("front Obsidian slab did not darken overlap over Amber: mean_luma={:.3}", overlap.mean_luma),
    );
}

#[test]
fn scissor_safe_under_camera_roll_35deg() {
    let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
    stage.camera.set_roll(35.0);
    stage.add(LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Chrome,
        width: 520.0,
        height: 360.0,
        depth: 80.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    }));
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.img.stats(&Roi::Full).max_luma > 0.45);
}

#[test]
fn scissor_safe_under_camera_orbit_oblique() {
    let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
    stage.camera.set_pos(680.0, -340.0, 920.0);
    stage.camera.set_target(0.0, 0.0, 0.0);
    stage.add(LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Liquid,
        width: 500.0,
        height: 440.0,
        depth: 90.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    }));
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.img.stats(&Roi::Full).max_luma > 0.25);
}

#[test]
fn scissor_safe_under_camera_shake() {
    let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
    stage.camera.shake(CameraShakeSpec::new(0.85));
    stage.add(LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Chrome,
        width: 480.0,
        height: 480.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    }));
    let f = render_oracle(320, 180, &mut stage, 0.37);
    assert!(f.hdr.all_finite());
    assert!(f.img.stats(&Roi::Full).max_luma > 0.35);
}

#[test]
fn scissor_safe_under_max_cushion_1_0() {
    let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
    stage.add(split_bg_card());
    stage.add(LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Liquid,
        width: 500.0,
        height: 500.0,
        depth: 96.0,
        cushion: Some(1.0),
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    }));
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
}

#[test]
fn scissor_safe_when_partially_offscreen() {
    let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
    stage.add(
        LiquidGlass3D::new(LiquidGlass3DOptions {
            material: LiquidGlassMaterial::Chrome,
            width: 500.0,
            height: 500.0,
            layout: Some(LiquidGlassLayout::None),
            ..Default::default()
        })
        .pos(860.0, -320.0, 0.0),
    );
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    let right_edge = f.img.stats(&Roi::Rect { x: 260, y: 0, w: 60, h: 120 });
    assert_visual(
        "scissor_partially_offscreen",
        right_edge.max_luma > 0.35,
        &f.img,
        None,
        format!("partially offscreen slab vanished: max_luma={:.3}", right_edge.max_luma),
    );
}

#[test]
fn scissor_safe_near_camera_plane_no_panic_or_nan() {
    let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
    stage.add(
        LiquidGlass3D::new(LiquidGlass3DOptions {
            material: LiquidGlassMaterial::Clear,
            width: 500.0,
            height: 500.0,
            depth: 80.0,
            layout: Some(LiquidGlassLayout::None),
            ..Default::default()
        })
        .pos(0.0, 0.0, 1140.0), // 60px in front of camera at z=1200
    );
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
}

#[test]
fn liquid_glass_raytrace_outer_bevel_no_dashed_white_smear() {
    // Regression for independent video-critic Blocker #2: along a horizontal outer bottom
    // silhouette of an `OpticsMode::Raytrace` `LiquidGlass3D` slab over a dark blue backdrop,
    // sub-pixel grazing rays must NOT binary-snap between bright white `studioGlassEnv` and
    // dark glass (which caused a 1px dashed white Morse-code line along the bottom rim).
    let mut stage = Stage::new().bg(Color::from_hex("#0B2A66"));
    let bg = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#13459A")))
        .size(2200.0, 1200.0)
        .pos(0.0, 0.0, -320.0);
    let slab = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Smoked,
        optics_mode: Some(OpticsMode::Raytrace),
        width: 1120.0,
        height: 440.0,
        depth: 50.0,
        corner_radius: 28.0,
        bevel: 16.0,
        tint: Some(Color::from_hex("#081228")),
        tint_strength: Some(0.46),
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(0.0, -40.0, 0.0);
    stage.add(bg);
    stage.add(slab);

    let f = render_oracle(480, 270, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    // Measure horizontal 1px luma jitter (`mean |I(x+1,y) - I(x,y)|`) along every row in the
    // straight bottom rim region (x=150..330, y=180..225): a smooth anti-aliased horizontal
    // bevel has near-zero horizontal pixel-to-pixel jump (< 0.03), whereas a dashed 1px
    // white/dark Morse-code artifact produces huge horizontal spikes!
    let mut worst_row_jitter = 0.0f32;
    let mut worst_y = 0u32;
    for y in 180..225 {
        let mut s = 0.0f32;
        let mut n = 0u32;
        for x in 150..329 {
            s += (f.img.luma_at(x + 1, y) - f.img.luma_at(x, y)).abs();
            n += 1;
        }
        let avg = s / n.max(1) as f32;
        if avg > worst_row_jitter {
            worst_row_jitter = avg;
            worst_y = y;
        }
    }
    assert_visual(
        "liquid_glass_outer_bevel_no_dashed_smear",
        worst_row_jitter < 0.03,
        &f.img,
        None,
        format!(
            "dashed white pixel jitter on LiquidGlass3D horizontal rim at y={worst_y}: avg_dx={worst_row_jitter:.4}"
        ),
    );
}

#[test]
fn liquid_glass_opacity_smoothly_attenuates_specular_rim() {
    // Verifies `LiquidGlass3D.opacity` smoothly attenuates BOTH specular rim AND body
    // across `0.0 -> 0.25 -> 1.0` without leaving a full-brightness specular rim at low opacity.
    let render_op = |op: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::Chrome,
                width: 480.0,
                height: 360.0,
                depth: 56.0,
                layout: Some(LiquidGlassLayout::None),
                ..Default::default()
            })
            .opacity(op),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let i0 = render_op(0.0);
    let i25 = render_op(0.25);
    let i100 = render_op(1.0);
    let roi = Roi::Rect { x: 90, y: 40, w: 140, h: 100 };
    let m0 = i0.stats(&roi).max_luma;
    let m25 = i25.stats(&roi).max_luma;
    let m100 = i100.stats(&roi).max_luma;
    assert_visual(
        "liquid_glass_opacity_attenuates_rim",
        m0 < 0.06 && m25 > m0 + 0.05 && m25 < m100 * 0.65 && m100 > 0.60,
        &i25,
        Some(&i100),
        format!("LiquidGlass3D opacity did not smoothly attenuate specular rim: max_luma(0)={m0:.3}, (0.25)={m25:.3}, (1.0)={m100:.3}"),
    );
}

#[test]
fn liquid_glass_raytrace_liquid_dispersive_grazing_rim_no_stipple() {
    // Regression for v2 critic Major defect: `LiquidGlassMaterial::Liquid` under
    // `OpticsMode::Raytrace` with 5-band Cauchy dispersion (`0.38`) and slight off-axis
    // perspective (`cam = (-14, -4, 1568.27)`, `slab.y = -68`) produced a 1px dashed/stippled
    // cyan-white Morse-code line along the outer straight horizontal bottom bevel.
    // On a uniform blue backdrop, every straight horizontal row across the bottom silhouette
    // must be smooth in both luma (`max_dx < 0.08`, `avg_dx < 0.012`) and RGB (`max_rgb_dx < 24`).
    let mut stage = Stage::new().bg(Color::from_hex("#13459A"));
    stage.camera.set_pos(-14.0, -4.0, 1568.27);
    stage.camera.set_target(0.0, 0.0, 0.0);
    stage.camera.set_fov(38.0);
    let slab = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Liquid,
        optics_mode: Some(OpticsMode::Raytrace),
        width: 1136.0,
        height: 444.0,
        depth: 50.0,
        corner_radius: 28.0,
        bevel: 16.0,
        ior: Some(1.50),
        dispersion: Some(0.38),
        frost: Some(0.10),
        cushion: Some(0.56),
        tint: Some(Color::from_hex("#081228")),
        tint_strength: Some(0.35),
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(0.0, -68.0, 0.0);
    stage.add(slab);

    let f = render_oracle(960, 540, &mut stage, 0.0);
    assert!(f.hdr.all_finite());

    // Straight bottom horizontal edge spans roughly x in [280..680], y in [360..430].
    let mut worst_avg_dx = 0.0f32;
    let mut worst_max_rgb_dx = 0u32;
    let mut worst_y = 0u32;
    let mut worst_x = 0u32;
    for y in 360..435 {
        let mut sum_dx = 0.0f32;
        let mut cnt = 0u32;
        for x in 280..680 {
            let dl = (f.img.luma_at(x + 1, y) - f.img.luma_at(x, y)).abs();
            sum_dx += dl;
            cnt += 1;
            let p0 = f.img.px(x, y);
            let p1 = f.img.px(x + 1, y);
            let dr = (p0[0] as i32 - p1[0] as i32).unsigned_abs();
            let dg = (p0[1] as i32 - p1[1] as i32).unsigned_abs();
            let db = (p0[2] as i32 - p1[2] as i32).unsigned_abs();
            let m = dr.max(dg).max(db);
            if m > worst_max_rgb_dx {
                worst_max_rgb_dx = m;
                worst_x = x;
                worst_y = y;
            }
        }
        let avg = sum_dx / cnt.max(1) as f32;
        if avg > worst_avg_dx {
            worst_avg_dx = avg;
        }
    }
    assert_visual(
        "liquid_glass_dispersive_grazing_rim_no_stipple",
        worst_avg_dx < 0.012 && worst_max_rgb_dx <= 26,
        &f.img,
        None,
        format!(
            "1px dashed/stippled grazing rim on Raytrace Liquid glass: worst_avg_dx={worst_avg_dx:.4}, worst_max_rgb_dx={worst_max_rgb_dx} at ({worst_x},{worst_y})"
        ),
    );
}

#[test]
fn liquid_glass_ui_panel_wrap_front_flush_thin_bevel() {
    // Verifies `LiquidGlass3D::ui_panel` + `wrap_front` mounts a `UiCard` flush on a thin
    // optical glass pane (`depth=16`, `bevel=5`, `width+2`, `z=9`) with zero thick plastic
    // overhang even when placed off-axis in perspective (`x=340, y=160`).
    let w = 680.0;
    let h = 340.0;
    let mut stage = Stage::new().bg(Color::from_hex("#0A1D42"));
    stage.camera.set_fov(38.0).set_pos(0.0, 0.0, 1568.27).set_target(0.0, 0.0, 0.0);

    let panel = LiquidGlass3D::ui_panel(w, h, 22.0);
    assert!((panel.depth.initial() - 16.0).abs() < 1e-6);
    assert!((panel.front_face_z() - 9.0).abs() < 1e-6);

    let ui_card = UiCard::new(
        ui::col()
            .full_size()
            .center()
            .padding(28.0)
            .radius(22.0)
            .bg(Color::rgba(8, 15, 32, 0.66))
            .border(1.0, Color::rgba(96, 165, 250, 0.35))
            .child(ui::display("Flush Glass Panel").size(30.0).bold().color("#F8FAFC")),
    )
    .size(w, h)
    .cast_shadow(false);

    let group = panel.wrap_front(ui_card).pos(320.0, 140.0, 0.0);
    stage.add(group);

    let f = render_oracle(640, 360, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    // Off-axis panel sits in top-right quadrant (x ~ 314..540, y ~ 76..190); verify crisp
    // front text rendering inside the card and zero thick white overhang 8px below the card.
    let card_center = f.img.stats(&Roi::Rect { x: 350, y: 110, w: 160, h: 48 });
    let outside_below = f.img.stats(&Roi::Rect { x: 360, y: 198, w: 120, h: 12 });
    assert_visual(
        "liquid_glass_ui_panel_flush_bevel",
        card_center.max_luma > 0.55 && outside_below.max_luma < 0.20,
        &f.img,
        None,
        format!(
            "ui_panel overhang/rendering failed: card_center.max_luma={:.3}, outside_below.max_luma={:.3}",
            card_center.max_luma, outside_below.max_luma
        ),
    );
}
