//! Metal GPU visual invariants for `UiCard` auto-bleed (`SurfaceBleed`), drop shadows,
//! rounded-corner clipping regressions, layout preservation, `StudioFloor`, and extreme sizes.

use bebou_motion::blocks::light_ribbon_3d::LightRibbon3DOptions;
use bebou_motion::prelude::*;

use crate::gpu_pool::{render_oracle, render_rgba};
use crate::oracle::{Roi, assert_visual};

fn card_on_stage(bg: Color, card: UiCard) -> Stage {
    let mut stage = Stage::new().bg(bg);
    stage.add(card);
    stage
}

fn header_pill_ui() -> UiNode {
    ui::row()
        .children([
            ui::text("1  Terminal Loop").size(22.0).color("#94A3B8"),
            ui::box_()
                .padding_xy(20.0, 10.0)
                .radius(24.0)
                .bg(Color::from_hex("#1D4ED8"))
                .border(2.0, Color::from_hex("#93C5FD"))
                .child(ui::text("2  ESP32-S3 Specs").size(22.0).bold().color("#FFFFFF")),
            ui::text("3  Clean C++ Drivers").size(22.0).color("#94A3B8"),
        ])
        .full_size()
        .center()
        .gap(28.0)
        .radius(48.0)
        .bg(Color::rgba(14, 24, 48, 0.92))
        .border(1.5, Color::rgba(148, 163, 184, 0.35))
        .shadow(0.0, 18.0, 42.0, Color::rgba(0, 0, 0, 0.60))
}

#[test]
fn header_pill_bottom_shadow_not_clipped() {
    // Reproduces Pierre's screenshot #2: a 920x96 pill with a 42px blur shadow offset +18px down.
    // Without Option A auto-bleed, the bottom shadow is sliced horizontally at the pill's 96px edge.
    let card = UiCard::new(header_pill_ui()).size(920.0, 96.0).pos(0.0, 0.0, 0.0);
    let mut stage = card_on_stage(Color::from_hex("#F1F5F9"), card);
    let img = render_rgba(480, 270, &mut stage, 0.0);

    // Locate the dark pill's exact bottom edge dynamically so we sample strictly the shadow tail.
    let pill_box = img
        .centroid_and_bbox(|p| p[0] < 60 && p[1] < 80 && p[2] < 120)
        .expect("dark pill body visible");
    let start_y = (pill_box.max_y + 2).min(img.h - 2);
    let end_y = (start_y + 20).min(img.h - 1);
    let mut col_lumas = Vec::new();
    for y in start_y..=end_y {
        let mut s = 0.0f32;
        for x in 200..280 {
            s += img.luma_at(x, y);
        }
        col_lumas.push(s / 80.0);
    }
    // Just below the pill (y=148..151) must be visibly darkened by shadow relative to far bg (y=168).
    let near_shadow = col_lumas[0].min(col_lumas[1]).min(col_lumas[2]);
    let far_bg = *col_lumas.last().unwrap();
    assert_visual(
        "header_pill_bottom_shadow_visible",
        far_bg - near_shadow > 0.06,
        &img,
        None,
        format!("expected smooth bottom shadow below pill: near={near_shadow:.3}, far={far_bg:.3}"),
    );

    // No single 1px vertical step in the shadow tail should jump abruptly (> 0.14 luma in 1px).
    let max_step = col_lumas
        .windows(2)
        .map(|w| (w[1] - w[0]).abs())
        .fold(0.0f32, f32::max);
    assert_visual(
        "header_pill_bottom_shadow_no_knife_cut",
        max_step < 0.14,
        &img,
        None,
        format!("abrupt shadow clip step detected: max_1px_step={max_step:.3}, profile={col_lumas:?}"),
    );
}

#[test]
fn header_pill_no_bright_bokeh_halo_ring() {
    // Reproduces Pierre's screenshot #2 with Cinema Bokeh active over a bright blue LightRibbon3D.
    // Previously `bokeh_coc.wgsl` discarded only `texA <= 0.015`, so soft shadow pixels wrote CoC=0
    // and punched a sharp bright blue ring around the pill.
    let mut stage = Stage::new().bg(Color::from_hex("#06122E"));
    stage.camera.set_aperture(1.8);
    stage.camera.set_focus_distance(1000.0);
    stage.camera.set_bokeh(CameraBokeh::default().max_radius(48.0));
    let bg_plate = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1D4ED8")))
        .size(2400.0, 1400.0)
        .pos(0.0, 0.0, -520.0);
    let ribbon = LightRibbon3D::new(LightRibbon3DOptions {
        mode: LightRibbonMode::Aurora,
        width: 2400.0,
        height: 1400.0,
        primary_color: Color::from_hex("#2563EB"),
        secondary_color: Color::from_hex("#0B1F54"),
        accent_color: Color::from_hex("#60A5FA"),
        intensity: 1.4,
        ..Default::default()
    })
    .pos(0.0, 0.0, -480.0);
    let pill = UiCard::new(header_pill_ui()).size(920.0, 96.0).pos(0.0, 0.0, 0.0);
    stage.add(bg_plate);
    stage.add(ribbon);
    stage.add(pill);

    let with_bokeh = render_oracle(480, 270, &mut stage, 0.0);
    assert!(with_bokeh.hdr.all_finite(), "HDR must be finite");
    assert!(with_bokeh.bokeh_ran, "background ribbon must trigger bokeh");

    // Check CoC in the soft shadow exterior band right below the centered 96px pill
    // (at 480x270 with camera z=1000 fov=45, pill spans y≈119..151 -> shadow band is y=154..166).
    let coc = with_bokeh.coc.as_ref().expect("CoC oracle expected");
    let scale_x = coc.w as f32 / 480.0;
    let scale_y = coc.h as f32 / 270.0;
    let shadow_band_coc = Roi::Rect {
        x: (190.0 * scale_x) as u32,
        y: (155.0 * scale_y) as u32,
        w: (100.0 * scale_x) as u32,
        h: (10.0 * scale_y) as u32,
    };
    let mean_coc = coc.mean_channel(&shadow_band_coc, 0).abs();
    assert_visual(
        "header_pill_shadow_coc_stays_defocused",
        mean_coc > 2.5,
        &with_bokeh.img,
        None,
        format!("soft shadow collapsed background CoC to {mean_coc:.2} (expected > 2.5)"),
    );

    // Compare against aperture=0: bokeh must NOT create a bright exterior halo brighter than
    // the background around the pill shadow.
    stage.camera.set_aperture(0.0);
    let no_bokeh = render_rgba(480, 270, &mut stage, 0.0);
    let ring = Roi::Rect {
        x: 160,
        y: 154,
        w: 160,
        h: 16,
    };
    let d = no_bokeh.diff(&with_bokeh.img, &ring);
    assert_visual(
        "header_pill_no_bright_bokeh_halo",
        d.max_brightening < 0.16,
        &with_bokeh.img,
        Some(&no_bokeh),
        format!(
            "bright bokeh halo ring detected outside pill: max_brightening={:.3}",
            d.max_brightening
        ),
    );
}

#[test]
fn full_size_rounded_card_shadow_over_glass_no_corner_triangles() {
    // Reproduces Pierre's screenshots #1 and #3: `.full_size().radius(24).shadow(...)` placed
    // directly over a LiquidGlass3D slab. With Option A auto-bleed + LiquidGlass CoC fix,
    // the 4 corner triangles outside the rounded arc must NOT show hard clipped square artifacts.
    let mut stage = Stage::new().bg(Color::from_hex("#0B2A66"));
    stage.camera.set_aperture(1.6);
    stage.camera.set_focus_distance(1000.0);
    stage.camera.set_bokeh(CameraBokeh::default().max_radius(42.0));
    let bg_card = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#1D4ED8")))
        .size(2200.0, 1200.0)
        .pos(0.0, 0.0, -520.0);
    let glass = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::ObsidianGlass,
        width: 460.0,
        height: 460.0,
        depth: 56.0,
        corner_radius: 44.0,
        bevel: 18.0,
        layout: Some(LiquidGlassLayout::None),
        ..Default::default()
    })
    .pos(0.0, 0.0, -28.0);
    let overlay = UiCard::new(
        ui::box_()
            .full_size()
            .radius(44.0)
            .bg(Color::rgba(15, 23, 42, 0.85))
            .border(3.0, Color::from_hex("#F59E0B"))
            .shadow(0.0, 14.0, 32.0, Color::rgba(0, 0, 0, 0.55)),
    )
    .size(460.0, 460.0)
    .pos(0.0, 0.0, 2.0);
    stage.add(bg_card);
    stage.add(glass);
    stage.add(overlay);

    let with_bokeh = render_oracle(480, 270, &mut stage, 0.0);
    assert!(with_bokeh.hdr.all_finite());

    // Measure the 4 exterior corner triangles of the 460x460 card (~115x115px at 480x270).
    let cw = 115.0f32;
    let ch = 115.0f32;
    let cx = 240.0 - cw * 0.5;
    let cy = 135.0 - ch * 0.5;
    let corners = Roi::CornerTriangles {
        x: cx,
        y: cy,
        w: cw,
        h: ch,
        r: 11.0,
        margin: 2.0,
    };
    let far_bg = Roi::Rect {
        x: 20,
        y: 20,
        w: 40,
        h: 40,
    };
    let c_stats = with_bokeh.img.stats(&corners);
    let bg_stats = with_bokeh.img.stats(&far_bg);
    // Exterior corner triangles must NOT contain bright white/silver square halo artifacts
    // brighter than the blue background!
    assert_visual(
        "full_size_card_over_glass_no_corner_triangles",
        c_stats.max_luma <= bg_stats.max_luma + 0.14,
        &with_bokeh.img,
        None,
        format!(
            "corner triangles show bright square artifact: corners max_luma={:.3} vs bg max_luma={:.3}",
            c_stats.max_luma, bg_stats.max_luma
        ),
    );
}

#[test]
fn auto_bleed_preserves_visible_card_bbox_and_centroid() {
    let make = |with_shadow: bool| {
        let mut root = ui::box_()
            .full_size()
            .radius(24.0)
            .bg(Color::from_hex("#F97316"));
        if with_shadow {
            root = root.shadow(16.0, 24.0, 48.0, Color::rgba(0, 0, 0, 0.55));
        }
        let mut stage = Stage::new().bg(Color::from_hex("#FFFFFF"));
        stage.add(UiCard::new(root).size(520.0, 300.0).pos(0.0, 0.0, 0.0));
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let no_sh = make(false);
    let with_sh = make(true);

    let is_orange = |p: [u8; 4]| p[0] > 210 && p[1] > 80 && p[1] < 160 && p[2] < 80;
    let g0 = no_sh.centroid_and_bbox(is_orange).expect("orange card without shadow");
    let g1 = with_sh.centroid_and_bbox(is_orange).expect("orange card with shadow");

    let dx = (g0.cx - g1.cx).abs();
    let dy = (g0.cy - g1.cy).abs();
    let dw = g0.width().abs_diff(g1.width());
    let dh = g0.height().abs_diff(g1.height());
    assert_visual(
        "auto_bleed_preserves_centroid_and_bbox",
        dx < 1.2 && dy < 1.2 && dw <= 2 && dh <= 2,
        &with_sh,
        Some(&no_sh),
        format!("auto-bleed shifted/scaled card! dx={dx:.2}, dy={dy:.2}, dw={dw}, dh={dh}"),
    );
}

#[test]
fn auto_bleed_preserves_row_layout_spacing() {
    let make = |with_shadow: bool| {
        let mut left_ui = ui::box_().full_size().radius(16.0).bg(Color::from_hex("#EF4444"));
        if with_shadow {
            left_ui = left_ui.shadow(0.0, 22.0, 44.0, Color::rgba(0, 0, 0, 0.5));
        }
        let right_ui = ui::box_().full_size().radius(16.0).bg(Color::from_hex("#10B981"));
        let left = UiCard::new(left_ui).size(360.0, 240.0);
        let right = UiCard::new(right_ui).size(360.0, 240.0);
        row(
            &[left.clone().into_node(), right.clone().into_node()],
            80.0,
            LayoutAlign::Center,
            0.0,
            0.0,
            None,
        );
        let mut stage = Stage::new().bg(Color::from_hex("#FFFFFF"));
        stage.add(left);
        stage.add(right);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = make(false);
    let b = make(true);
    let is_red = |p: [u8; 4]| p[0] > 200 && p[1] < 100 && p[2] < 100;
    let is_green = |p: [u8; 4]| p[1] > 150 && p[0] < 80;
    let ra = a.centroid_and_bbox(is_red).unwrap();
    let ga = a.centroid_and_bbox(is_green).unwrap();
    let rb = b.centroid_and_bbox(is_red).unwrap();
    let gb = b.centroid_and_bbox(is_green).unwrap();
    let spacing_a = ga.cx - ra.cx;
    let spacing_b = gb.cx - rb.cx;
    assert_visual(
        "auto_bleed_preserves_row_spacing",
        (spacing_a - spacing_b).abs() < 1.5,
        &b,
        Some(&a),
        format!("row spacing drifted: without_shadow={spacing_a:.2} vs with_shadow={spacing_b:.2}"),
    );
}

#[test]
fn auto_bleed_preserves_stack_layout_alignment() {
    let make = |with_shadow: bool| {
        let mut top_ui = ui::box_().full_size().radius(14.0).bg(Color::from_hex("#3B82F6"));
        if with_shadow {
            top_ui = top_ui.shadow(0.0, 20.0, 40.0, Color::rgba(0, 0, 0, 0.45));
        }
        let bot_ui = ui::box_().full_size().radius(14.0).bg(Color::from_hex("#A855F7"));
        let top = UiCard::new(top_ui).size(420.0, 180.0);
        let bot = UiCard::new(bot_ui).size(420.0, 180.0);
        stack(
            &[top.clone().into_node(), bot.clone().into_node()],
            60.0,
            LayoutAlign::Center,
            0.0,
            0.0,
            None,
        );
        let mut stage = Stage::new().bg(Color::from_hex("#FFFFFF"));
        stage.add(top);
        stage.add(bot);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = make(false);
    let b = make(true);
    let is_blue = |p: [u8; 4]| p[2] > 200 && p[0] < 100;
    let is_purple = |p: [u8; 4]| p[0] > 130 && p[2] > 200 && p[1] < 120;
    let ta = a.centroid_and_bbox(is_blue).unwrap();
    let ba = a.centroid_and_bbox(is_purple).unwrap();
    let tb = b.centroid_and_bbox(is_blue).unwrap();
    let bb = b.centroid_and_bbox(is_purple).unwrap();
    assert_visual(
        "auto_bleed_preserves_stack_alignment",
        ((ba.cy - ta.cy) - (bb.cy - tb.cy)).abs() < 1.5,
        &b,
        Some(&a),
        format!("stack spacing drifted: {:.2} vs {:.2}", ba.cy - ta.cy, bb.cy - tb.cy),
    );
}

#[test]
fn auto_bleed_preserves_align_to_anchor() {
    let anchor = UiCard::new(ui::box_().full_size().bg(Color::from_hex("#EF4444")))
        .size(300.0, 200.0)
        .pos(-120.0, 0.0, 0.0);
    let target = UiCard::new(
        ui::box_()
            .full_size()
            .radius(16.0)
            .bg(Color::from_hex("#22C55E"))
            .shadow(18.0, 22.0, 44.0, Color::rgba(0, 0, 0, 0.5)),
    )
    .size(220.0, 200.0);
    align_to(&target, &anchor, AlignAnchor::Right, 40.0);
    let mut stage = Stage::new().bg(Color::from_hex("#FFFFFF"));
    stage.add(anchor);
    stage.add(target);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let r = img.centroid_and_bbox(|p| p[0] > 200 && p[1] < 100 && p[2] < 100).unwrap();
    let g = img.centroid_and_bbox(|p| p[1] > 160 && p[0] < 80).unwrap();
    assert_visual(
        "auto_bleed_preserves_align_to",
        g.min_x > r.max_x && (r.cy - g.cy).abs() < 1.5,
        &img,
        None,
        format!("align_to misaligned: red={r:?}, green={g:?}"),
    );
}

macro_rules! asymmetric_offset_test {
    ($name:ident, $dx:expr, $dy:expr) => {
        #[test]
        fn $name() {
            let bare = UiCard::new(
                ui::box_()
                    .full_size()
                    .radius(20.0)
                    .bg(Color::from_hex("#EC4899")),
            )
            .size(380.0, 240.0);
            let shadowed = UiCard::new(
                ui::box_()
                    .full_size()
                    .radius(20.0)
                    .bg(Color::from_hex("#EC4899"))
                    .shadow($dx, $dy, 36.0, Color::rgba(0, 0, 0, 0.55)),
            )
            .size(380.0, 240.0);
            let mut s0 = card_on_stage(Color::from_hex("#FFFFFF"), bare);
            let mut s1 = card_on_stage(Color::from_hex("#FFFFFF"), shadowed);
            let i0 = render_rgba(320, 180, &mut s0, 0.0);
            let i1 = render_rgba(320, 180, &mut s1, 0.0);
            let is_pink = |p: [u8; 4]| p[0] > 200 && p[2] > 120 && p[1] < 110;
            let g0 = i0.centroid_and_bbox(is_pink).unwrap();
            let g1 = i1.centroid_and_bbox(is_pink).unwrap();
            assert_visual(
                stringify!($name),
                (g0.cx - g1.cx).abs() < 1.2 && (g0.cy - g1.cy).abs() < 1.2,
                &i1,
                Some(&i0),
                format!("asymmetric shadow ({}, {}) shifted card centroid: {g0:?} vs {g1:?}", $dx, $dy),
            );
        }
    };
}

asymmetric_offset_test!(auto_bleed_asymmetric_pos_pos, 32.0, 42.0);
asymmetric_offset_test!(auto_bleed_asymmetric_neg_neg, -32.0, -42.0);
asymmetric_offset_test!(auto_bleed_asymmetric_zero_down, 0.0, 56.0);
asymmetric_offset_test!(auto_bleed_asymmetric_left_zero, -48.0, 0.0);

#[test]
fn studio_floor_shadow_uses_logical_size_not_bleed() {
    let make = |with_ui_shadow: bool| {
        let mut root = ui::box_()
            .full_size()
            .radius(20.0)
            .bg(Color::from_hex("#2563EB"));
        if with_ui_shadow {
            root = root.shadow(0.0, 30.0, 60.0, Color::rgba(0, 0, 0, 0.55));
        }
        let mut stage = Stage::new()
            .bg(Color::from_hex("#F5F5F7"))
            .floor(StudioFloorOptions {
                y: 260.0,
                shadow_opacity: 0.45,
                ..Default::default()
            });
        stage.camera.set_pos(0.0, -180.0, 1250.0);
        stage.camera.set_target(0.0, 40.0, 0.0);
        stage.add(
            UiCard::new(root)
                .size(480.0, 260.0)
                .pos(0.0, -20.0, 0.0)
                .cast_shadow(true),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let a = make(false);
    let b = make(true);
    // Floor region strictly below the UI drop shadow (bottom strip y=148..176).
    let floor_roi = Roi::Rect {
        x: 60,
        y: 148,
        w: 200,
        h: 28,
    };
    let d = a.diff(&b, &floor_roi);
    assert_visual(
        "studio_floor_uses_logical_size",
        d.mean_abs_luma < 0.03,
        &b,
        Some(&a),
        format!("StudioFloor shadow bloated by UI bleed: mean_abs_luma={:.4}", d.mean_abs_luma),
    );
}

#[test]
fn dynamic_bleed_transition_t0_to_t1_no_clipping() {
    let card = UiCard::dynamic(|t| {
        let mut b = ui::box_()
            .full_size()
            .radius(24.0)
            .bg(Color::from_hex("#0EA5E9"));
        if t >= 0.5 {
            b = b.shadow(0.0, 24.0, 48.0, Color::rgba(0, 0, 0, 0.6));
        }
        b
    })
    .size(460.0, 240.0);

    let mut stage = card_on_stage(Color::from_hex("#FFFFFF"), card);
    let mut gpu = crate::gpu_pool::checkout(320, 180);
    let r0 = gpu.render_frame_rgba(&mut stage, 0.0, None, 0).unwrap();
    let r1 = gpu.render_frame_rgba(&mut stage, 1.0, Some(0.0), 1).unwrap();
    let i0 = crate::oracle::ImageBuf::from_gpu(320, 180, r0);
    let i1 = crate::oracle::ImageBuf::from_gpu(320, 180, r1);

    // Card centroid must remain rock-steady across the bleed size jump!
    let is_cyan = |p: [u8; 4]| p[2] > 200 && p[1] > 140 && p[0] < 80;
    let g0 = i0.centroid_and_bbox(is_cyan).unwrap();
    let g1 = i1.centroid_and_bbox(is_cyan).unwrap();
    // And shadow below the card must appear at t=1.0!
    let below = Roi::Rect {
        x: 120,
        y: (g1.max_y + 4).min(170),
        w: 80,
        h: 8,
    };
    let s0 = i0.stats(&below);
    let s1 = i1.stats(&below);
    assert_visual(
        "dynamic_bleed_transition",
        (g0.cx - g1.cx).abs() < 1.2 && (g0.cy - g1.cy).abs() < 1.2 && s0.mean_luma - s1.mean_luma > 0.05,
        &i1,
        Some(&i0),
        format!(
            "dynamic bleed failed: g0={g0:?}, g1={g1:?}, below_luma t0={:.3} t1={:.3}",
            s0.mean_luma, s1.mean_luma
        ),
    );
}

#[test]
fn nested_child_shadow_bleed_visible_outside_parent() {
    let ui_tree = ui::box_()
        .full_size()
        .center()
        .child(
            ui::box_()
                .width(320.0)
                .height(180.0)
                .radius(24.0)
                .bg(Color::from_hex("#18181B"))
                .shadow(0.0, 26.0, 44.0, Color::rgba(0, 0, 0, 0.6)),
        );
    let card = UiCard::new(ui_tree).size(320.0, 180.0);
    let mut stage = card_on_stage(Color::from_hex("#FFFFFF"), card);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let below = Roi::Rect {
        x: 130,
        y: 108,
        w: 60,
        h: 10,
    };
    let st = img.stats(&below);
    assert_visual(
        "nested_child_shadow_bleed",
        st.mean_luma < 0.94,
        &img,
        None,
        format!("nested child shadow was clipped: below mean_luma={:.3}", st.mean_luma),
    );
}

#[test]
fn bleed_clamped_safely_at_max_192px_no_panic() {
    let card = UiCard::new(
        ui::box_()
            .full_size()
            .radius(20.0)
            .bg(Color::from_hex("#4F46E5"))
            .shadow(200.0, 200.0, 400.0, Color::rgba(0, 0, 0, 0.5)),
    )
    .size(300.0, 180.0);
    let mut stage = card_on_stage(Color::from_hex("#FFFFFF"), card);
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.img.centroid_and_bbox(|p| p[2] > 180 && p[0] < 130).is_some());
}

#[test]
fn extreme_wide_aspect_max_texture_dim_clamped_cleanly() {
    // Tests both-axis max_texture_dim clamping (4000x80 at dpr=2 would exceed 4096 without clamp).
    let card = UiCard::new(
        ui::box_()
            .full_size()
            .bg(Color::from_hex("#EF4444"))
            .shadow(0.0, 12.0, 24.0, Color::rgba(0, 0, 0, 0.5)),
    )
    .size(4000.0, 100.0)
    .dpr(2.0);
    let mut stage = card_on_stage(Color::from_hex("#09090B"), card);
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    let center = f.img.stats(&Roi::Rect { x: 100, y: 82, w: 120, h: 16 });
    assert_visual(
        "extreme_wide_aspect_clamped",
        center.mean_rgba[0] > 150.0,
        &f.img,
        None,
        format!("wide card rendered blank/corrupt: center={:?}", center.mean_rgba),
    );
}

#[test]
fn extreme_tall_aspect_max_texture_dim_clamped_cleanly() {
    // Regression for previously missing height clamp against `max_texture_dimension_2d`.
    let card = UiCard::new(
        ui::box_()
            .full_size()
            .bg(Color::from_hex("#22C55E"))
            .shadow(12.0, 0.0, 24.0, Color::rgba(0, 0, 0, 0.5)),
    )
    .size(100.0, 4000.0)
    .dpr(2.0);
    let mut stage = card_on_stage(Color::from_hex("#09090B"), card);
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    let center = f.img.stats(&Roi::Rect { x: 152, y: 40, w: 16, h: 100 });
    assert_visual(
        "extreme_tall_aspect_clamped",
        center.mean_rgba[1] > 130.0,
        &f.img,
        None,
        format!("tall card rendered blank/corrupt: center={:?}", center.mean_rgba),
    );
}

#[test]
fn thin_1px_vertical_divider_not_blank_on_gpu() {
    // Regression for 1px thin surfaces that previously hit `width/height` rounding issues.
    let divider = UiCard::new(ui::box_().full_size().bg(Color::WHITE))
        .size(6.0, 600.0)
        .dpr(0.5);
    let mut stage = card_on_stage(Color::from_hex("#09090B"), divider);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let st = img.stats(&Roi::Rect { x: 154, y: 40, w: 12, h: 100 });
    assert_visual(
        "thin_vertical_divider_visible",
        st.max_luma > 0.35,
        &img,
        None,
        format!("thin vertical divider vanished: max_luma={:.3}", st.max_luma),
    );
}

#[test]
fn thin_1px_horizontal_divider_not_blank_on_gpu() {
    let divider = UiCard::new(ui::box_().full_size().bg(Color::WHITE))
        .size(900.0, 6.0)
        .dpr(0.5);
    let mut stage = card_on_stage(Color::from_hex("#09090B"), divider);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let st = img.stats(&Roi::Rect { x: 80, y: 84, w: 160, h: 12 });
    assert_visual(
        "thin_horizontal_divider_visible",
        st.max_luma > 0.35,
        &img,
        None,
        format!("thin horizontal divider vanished: max_luma={:.3}", st.max_luma),
    );
}

#[test]
fn shadow_on_dark_and_light_bg_monotonic_radial_decay() {
    for (label, bg) in [
        ("light", Color::from_hex("#FFFFFF")),
        ("dark", Color::from_hex("#1E293B")),
    ] {
        let card = UiCard::new(
            ui::box_()
                .full_size()
                .radius(150.0)
                .bg(Color::from_hex("#38BDF8"))
                .shadow(0.0, 0.0, 48.0, Color::rgba(0, 0, 0, 0.7)),
        )
        .size(300.0, 300.0);
        let mut stage = card_on_stage(bg, card);
        let img = render_rgba(320, 180, &mut stage, 0.0);
        let disc = img
            .centroid_and_bbox(|p| p[2] > 180 && p[1] > 140 && p[0] < 100)
            .expect("cyan disc visible");
        let r_start = ((disc.width().max(disc.height()) / 2) + 4).min(56);
        let prof = img.radial_luma_profile(disc.cx, disc.cy, r_start, (r_start + 22).min(85), 32);
        assert_visual(
            &format!("shadow_radial_decay_{label}"),
            prof.max_step < 0.12,
            &img,
            None,
            format!("{label} shadow had discontinuous step: {prof:?}"),
        );
    }
}

#[test]
fn card_with_3d_tilt_and_shadow_bleed_no_corner_clip() {
    let card = UiCard::new(
        ui::box_()
            .full_size()
            .radius(28.0)
            .bg(Color::from_hex("#1E293B"))
            .border(3.0, Color::from_hex("#38BDF8"))
            .shadow(0.0, 20.0, 44.0, Color::rgba(0, 0, 0, 0.6)),
    )
    .size(560.0, 340.0)
    .rot(-12.0, 22.0, 0.0);
    let mut stage = card_on_stage(Color::from_hex("#F8FAFC"), card);
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    let below = f.img.stats(&Roi::Rect { x: 110, y: 124, w: 100, h: 16 });
    assert_visual(
        "tilted_card_shadow_bleed",
        below.min_luma < 0.88,
        &f.img,
        None,
        format!("tilted card shadow missing: min_luma={:.3}", below.min_luma),
    );
}

#[test]
fn zero_opacity_shadowed_card_invisible() {
    let mut s_bg = Stage::new().bg(Color::from_hex("#E2E8F0"));
    let ref_img = render_rgba(320, 180, &mut s_bg, 0.0);

    let card = UiCard::new(
        ui::box_()
            .full_size()
            .radius(20.0)
            .bg(Color::from_hex("#09090B"))
            .shadow(0.0, 20.0, 40.0, Color::rgba(0, 0, 0, 0.8)),
    )
    .size(500.0, 300.0)
    .opacity(0.0);
    let mut s_card = card_on_stage(Color::from_hex("#E2E8F0"), card);
    let img = render_rgba(320, 180, &mut s_card, 0.0);

    let d = ref_img.diff(&img, &Roi::Full);
    assert_visual(
        "zero_opacity_shadowed_card_invisible",
        d.max_abs_rgb <= 2,
        &img,
        Some(&ref_img),
        format!("opacity=0 shadowed card leaked pixels: max_abs_rgb={}", d.max_abs_rgb),
    );
}

#[test]
fn overlapping_shadowed_cards_respect_z_order() {
    let back = UiCard::new(
        ui::box_()
            .full_size()
            .radius(20.0)
            .bg(Color::from_hex("#EF4444"))
            .shadow(0.0, 20.0, 40.0, Color::rgba(0, 0, 0, 0.5)),
    )
    .size(480.0, 280.0)
    .pos(-40.0, 0.0, -40.0);
    let front = UiCard::new(
        ui::box_()
            .full_size()
            .radius(20.0)
            .bg(Color::from_hex("#10B981"))
            .shadow(0.0, 20.0, 40.0, Color::rgba(0, 0, 0, 0.5)),
    )
    .size(480.0, 280.0)
    .pos(40.0, 0.0, 40.0);
    let mut stage = Stage::new().bg(Color::from_hex("#FFFFFF"));
    stage.add(back);
    stage.add(front);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    // Overlap center (160, 90) must be green (front), not red (back).
    let overlap = img.stats(&Roi::Rect { x: 145, y: 78, w: 30, h: 24 });
    assert_visual(
        "overlapping_shadowed_cards_z_order",
        overlap.mean_rgba[1] > overlap.mean_rgba[0] + 60.0,
        &img,
        None,
        format!("front green card occluded by back red bleed: overlap={:?}", overlap.mean_rgba),
    );
}

#[test]
fn white_card_on_white_bg_no_dark_premul_corner_seam() {
    let card = UiCard::new(
        ui::box_()
            .full_size()
            .radius(32.0)
            .bg(Color::WHITE),
    )
    .size(440.0, 260.0);
    let mut stage = card_on_stage(Color::WHITE, card);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let st = img.stats(&Roi::Full);
    assert_visual(
        "white_card_on_white_bg_no_seam",
        st.min_luma > 0.97,
        &img,
        None,
        format!("white card on white bg left dark premul seam: min_luma={:.3}", st.min_luma),
    );
}
