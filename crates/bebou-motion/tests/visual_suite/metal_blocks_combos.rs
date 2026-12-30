//! Metal GPU visual invariants for remaining 3D blocks (`DitherWaveCard`, `LightRibbon3D`,
//! `BokehField3D`, `TelemetryConsole3D`, `MacroCursor`, `LetterPortal`, `EdgeGlowFrame`,
//! `Paper*` cutout world) and pairwise cross-feature combinations.

use bebou_motion::blocks::light_ribbon_3d::LightRibbon3DOptions;
use bebou_motion::blocks::macro_cursor::MacroCursorOptions;
use bebou_motion::blocks::{
    BokehField3DOptions, DitherWaveCardOptions, TelemetryClusterOptions,
    TelemetryConsole3DOptions,
};
use bebou_motion::prelude::*;

use crate::gpu_pool::{render_oracle, render_rgba};
use crate::oracle::{Roi, assert_visual};

fn dw_card(progress: f64, origin: DitherWaveOrigin, palette: DitherWavePalette) -> DitherWaveCard {
    DitherWaveCard::new(DitherWaveCardOptions {
        width: 560.0,
        height: 360.0,
        progress,
        origin,
        palette,
        ..DitherWaveCardOptions::new(
            ui::box_().full_size().bg(Color::from_hex("#0F172A")),
            ui::box_().full_size().bg(Color::from_hex("#F8FAFC")),
        )
    })
}

// --- DitherWaveCard palettes & origins ---

macro_rules! dw_palette_test {
    ($name:ident, $pal:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new().bg(Color::from_hex("#050508"));
            stage.add(dw_card(0.5, DitherWaveOrigin::Bottom, $pal));
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite());
            let st = f.img.stats(&Roi::Rect { x: 100, y: 45, w: 120, h: 90 });
            assert_visual(
                stringify!($name),
                st.mean_chroma > 0.04,
                &f.img,
                None,
                format!("DitherWaveCard wave lacked chromatic band: mean_chroma={:.4}", st.mean_chroma),
            );
        }
    };
}

dw_palette_test!(dither_wave_palette_iridescent, DitherWavePalette::Iridescent);
dw_palette_test!(dither_wave_palette_bebou, DitherWavePalette::Bebou);
dw_palette_test!(dither_wave_palette_cobalt, DitherWavePalette::Cobalt);
dw_palette_test!(dither_wave_palette_nothing, DitherWavePalette::Nothing);
dw_palette_test!(
    dither_wave_palette_custom,
    DitherWavePalette::Custom([
        Color::from_hex("#10B981"),
        Color::from_hex("#22C55E"),
        Color::from_hex("#FACC15"),
        Color::from_hex("#F97316"),
        Color::from_hex("#EF4444"),
    ])
);

macro_rules! dw_origin_test {
    ($name:ident, $origin:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new().bg(Color::from_hex("#050508"));
            stage.add(dw_card(0.5, $origin, DitherWavePalette::Iridescent));
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite());
            let st = f.img.stats(&Roi::Rect { x: 100, y: 45, w: 120, h: 90 });
            assert_visual(
                stringify!($name),
                st.std_luma > 0.08,
                &f.img,
                None,
                format!("DitherWaveCard origin {:?} flat: std_luma={:.4}", $origin, st.std_luma),
            );
        }
    };
}

dw_origin_test!(dither_wave_origin_bottom, DitherWaveOrigin::Bottom);
dw_origin_test!(dither_wave_origin_top, DitherWaveOrigin::Top);
dw_origin_test!(dither_wave_origin_left, DitherWaveOrigin::Left);
dw_origin_test!(dither_wave_origin_right, DitherWaveOrigin::Right);
dw_origin_test!(dither_wave_origin_center, DitherWaveOrigin::Center);
dw_origin_test!(dither_wave_origin_custom, DitherWaveOrigin::Custom(0.2, 0.8));

#[test]
fn dither_wave_ping_pong_cycle_0_05_1_15_2() {
    let render_p = |p: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#050508"));
        stage.add(dw_card(p, DitherWaveOrigin::Bottom, DitherWavePalette::Iridescent));
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let p0 = render_p(0.0);
    let p05 = render_p(0.5);
    let p1 = render_p(1.0);
    let p15 = render_p(1.5);
    let p2 = render_p(2.0);
    let roi = Roi::Rect { x: 120, y: 65, w: 80, h: 50 };
    // p=0 dark before, p=1 bright after, p=2 returns identically to p=0, midpoints have wave chroma.
    assert_visual(
        "dither_wave_ping_pong_rest_states",
        p0.stats(&roi).mean_luma < 0.20
            && p1.stats(&roi).mean_luma > 0.80
            && p0.diff(&p2, &roi).max_abs_rgb <= 2,
        &p2,
        Some(&p0),
        format!(
            "ping-pong rest states broken: l(0)={:.3}, l(1)={:.3}, diff(0,2)={}",
            p0.stats(&roi).mean_luma,
            p1.stats(&roi).mean_luma,
            p0.diff(&p2, &roi).max_abs_rgb
        ),
    );
    assert_visual(
        "dither_wave_ping_pong_active_waves",
        p05.stats(&roi).mean_chroma > 0.04 && p15.stats(&roi).mean_chroma > 0.04,
        &p15,
        Some(&p05),
        format!(
            "ping-pong midpoints missing wave chroma: c(0.5)={:.4}, c(1.5)={:.4}",
            p05.stats(&roi).mean_chroma,
            p15.stats(&roi).mean_chroma
        ),
    );
}

#[test]
fn dither_wave_3d_tilted_with_bokeh_finite() {
    let mut stage = Stage::new().bg(Color::from_hex("#050508"));
    stage.camera.set_aperture(1.8);
    stage.camera.set_focus_distance(1200.0);
    stage.add(
        dw_card(0.5, DitherWaveOrigin::Left, DitherWavePalette::Cobalt).rot(-14.0, 22.0, 0.0),
    );
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.img.stats(&Roi::Full).max_luma > 0.35);
}

// --- LightRibbon3D ---

macro_rules! light_ribbon_mode_test {
    ($name:ident, $mode:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new().bg(Color::from_hex("#050508"));
            stage.add(LightRibbon3D::new(LightRibbon3DOptions {
                mode: $mode,
                width: 1920.0,
                height: 1080.0,
                intensity: 1.3,
                ..Default::default()
            }));
            let f = render_oracle(320, 180, &mut stage, 0.4);
            assert!(f.hdr.all_finite());
            let st = f.img.stats(&Roi::Full);
            assert_visual(
                stringify!($name),
                st.max_luma > 0.18 && st.std_luma > 0.02,
                &f.img,
                None,
                format!("LightRibbon3D {:?} blank/flat: max={:.3}, std={:.4}", $mode, st.max_luma, st.std_luma),
            );
        }
    };
}

light_ribbon_mode_test!(light_ribbon_silk_renders, LightRibbonMode::Silk);
light_ribbon_mode_test!(light_ribbon_flare_renders, LightRibbonMode::Flare);
light_ribbon_mode_test!(light_ribbon_aurora_renders, LightRibbonMode::Aurora);

#[test]
fn light_ribbon_zero_intensity_and_zero_opacity_invisible() {
    let mut s_bg = Stage::new().bg(Color::from_hex("#09090B"));
    let bg = render_rgba(320, 180, &mut s_bg, 0.0);

    let mut s_int = Stage::new().bg(Color::from_hex("#09090B"));
    s_int.add(LightRibbon3D::new(LightRibbon3DOptions {
        intensity: 0.0,
        ..Default::default()
    }));
    let i_int = render_rgba(320, 180, &mut s_int, 0.0);

    let mut s_op = Stage::new().bg(Color::from_hex("#09090B"));
    s_op.add(LightRibbon3D::new(LightRibbon3DOptions::default()).opacity(0.0));
    let i_op = render_rgba(320, 180, &mut s_op, 0.0);

    assert_visual(
        "light_ribbon_zero_intensity",
        bg.diff(&i_int, &Roi::Full).max_abs_rgb <= 2,
        &i_int,
        Some(&bg),
        "intensity=0 ribbon leaked light",
    );
    assert_visual(
        "light_ribbon_zero_opacity",
        bg.diff(&i_op, &Roi::Full).max_abs_rgb <= 2,
        &i_op,
        Some(&bg),
        "opacity=0 ribbon leaked light",
    );
}

// --- BokehField3D ---

macro_rules! bokeh_field_layout_test {
    ($name:ident, $layout:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new().bg(Color::from_hex("#050508"));
            stage.camera.set_aperture(2.0);
            stage.camera.set_focus_distance(1200.0);
            stage.camera.set_bokeh(CameraBokeh::default().max_radius(48.0));
            stage.add(BokehField3D::new(BokehField3DOptions {
                layout: $layout,
                slices: 5,
                points_per_slice: 14,
                ..Default::default()
            }));
            let f = render_oracle(320, 180, &mut stage, 0.5);
            assert!(f.hdr.all_finite());
            assert!(f.bokeh_ran);
            let st = f.img.stats(&Roi::Full);
            assert_visual(
                stringify!($name),
                st.max_luma > 0.25 && st.mean_chroma > 0.01,
                &f.img,
                None,
                format!("BokehField3D {:?} dim/empty: max_luma={:.3}, chroma={:.4}", $layout, st.max_luma, st.mean_chroma),
            );
        }
    };
}

bokeh_field_layout_test!(bokeh_field_tidal, BokehFieldLayout::Tidal);
bokeh_field_layout_test!(bokeh_field_orbital, BokehFieldLayout::Orbital);
bokeh_field_layout_test!(bokeh_field_afterglow, BokehFieldLayout::Afterglow);

// --- TelemetryConsole3D & cluster ---

macro_rules! telemetry_preset_test {
    ($name:ident, $preset:expr, $align:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new().bg(Color::from_hex("#050508"));
            stage.add(TelemetryConsole3D::new(TelemetryConsole3DOptions {
                preset: $preset,
                align: $align,
                width: 640.0,
                height: 320.0,
                ..Default::default()
            }));
            let f = render_oracle(320, 180, &mut stage, 0.6);
            assert!(f.hdr.all_finite());
            let st = f.img.stats(&Roi::Rect { x: 80, y: 40, w: 160, h: 100 });
            assert_visual(
                stringify!($name),
                st.max_luma > 0.25,
                &f.img,
                None,
                format!("TelemetryConsole3D {:?} blank: max_luma={:.3}", $preset, st.max_luma),
            );
        }
    };
}

telemetry_preset_test!(telemetry_rust_left, TelemetryPreset::Rust, TelemetryAlign::Left);
telemetry_preset_test!(telemetry_shader_right, TelemetryPreset::Shader, TelemetryAlign::Right);
telemetry_preset_test!(telemetry_system_left, TelemetryPreset::System, TelemetryAlign::Left);

#[test]
fn telemetry_cluster_renders_multiple_panels() {
    let mut stage = Stage::new().bg(Color::from_hex("#050508"));
    let (cluster, _) = create_telemetry_cluster(TelemetryClusterOptions::default());
    stage.add(cluster);
    let f = render_oracle(320, 180, &mut stage, 0.4);
    assert!(f.hdr.all_finite());
    assert!(f.img.stats(&Roi::Full).max_luma > 0.20);
}

// --- MacroCursor ---

#[test]
fn macro_cursor_fill_opacity_and_pressed_scale() {
    let make = |fill: f64, press: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#050508"));
        let c = MacroCursor::new(MacroCursorOptions {
            fill_opacity: fill,
            oled_matrix: false,
            ..Default::default()
        });
        c.pressed.set_initial(press);
        stage.add(c);
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let outline = make(0.0, 0.0);
    let solid = make(1.0, 0.0);
    let pressed = make(1.0, 1.0);
    let roi = Roi::Rect { x: 120, y: 50, w: 80, h: 80 };
    assert_visual(
        "macro_cursor_fill_opacity",
        solid.stats(&roi).mean_luma > outline.stats(&roi).mean_luma + 0.015,
        &solid,
        Some(&outline),
        "fill_opacity=1 did not brighten cursor interior",
    );
    let g_open = solid.centroid_and_bbox(|p| p[0] > 80 || p[2] > 80).unwrap();
    let g_press = pressed.centroid_and_bbox(|p| p[0] > 80 || p[2] > 80).unwrap();
    assert_visual(
        "macro_cursor_pressed_shrinks",
        g_press.area_px < g_open.area_px,
        &pressed,
        Some(&solid),
        format!("pressed cursor did not shrink: open={} vs pressed={}", g_open.area_px, g_press.area_px),
    );
}

#[test]
fn macro_cursor_oled_matrix_near_vs_far_nyquist() {
    let make = |cam_z: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#050508"));
        stage.camera.set_pos(0.0, 0.0, cam_z);
        stage.add(MacroCursor::new(MacroCursorOptions {
            fill_opacity: 0.9,
            oled_matrix: true,
            oled_pitch: 6.0,
            oled_intensity: 1.0,
            ..Default::default()
        }));
        render_oracle(320, 180, &mut stage, 0.0)
    };
    let near = make(420.0);
    let far = make(1600.0);
    assert!(near.hdr.all_finite() && far.hdr.all_finite());
    assert!(near.img.stats(&Roi::Full).max_luma > 0.35);
    assert!(far.img.stats(&Roi::Full).max_luma > 0.25);
}

// --- LetterPortal ---

#[test]
fn letter_portal_dive_flips_stage_background() {
    let portal = LetterPortal::new("Motion").theme(LetterPortalTheme::Light);
    let mut stage = Stage::new().bg(Color::WHITE);
    stage.add(portal.clone());
    let dive_act = portal.dive(&stage, 1.0, 0.2, Color::from_hex("#09090B"), 24.0);
    stage.act(|a| {
        a.run(dive_act);
    });
    let f_start = render_rgba(320, 180, &mut stage, 0.05);
    let f_end = render_rgba(320, 180, &mut stage, 0.98);
    assert_visual(
        "letter_portal_dive_flips_bg",
        f_start.stats(&Roi::Full).mean_luma > 0.65 && f_end.stats(&Roi::Full).mean_luma < 0.12,
        &f_end,
        Some(&f_start),
        format!(
            "LetterPortal dive did not transition light->dark: start={:.3}, end={:.3}",
            f_start.stats(&Roi::Full).mean_luma,
            f_end.stats(&Roi::Full).mean_luma
        ),
    );
}

// --- EdgeGlowFrame ---

#[test]
fn edge_glow_frame_hollow_interior_and_glowing_perimeter() {
    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    let frame = EdgeGlowFrame::new().size(1100.0, 620.0);
    stage.add(frame);
    let img = render_rgba(320, 180, &mut stage, 0.3);
    let center = img.stats(&Roi::Rect { x: 130, y: 70, w: 60, h: 40 });
    let edge = img.stats(&Roi::BorderPerimeter {
        x: 68,
        y: 38,
        w: 184,
        h: 104,
        thickness: 14,
    });
    assert_visual(
        "edge_glow_hollow_interior",
        center.max_luma < 0.12 && edge.max_luma > 0.30 && edge.mean_chroma > 0.05,
        &img,
        None,
        format!(
            "EdgeGlowFrame failed hollow/perimeter invariant: center_max={:.3}, edge_max={:.3}, edge_chroma={:.4}",
            center.max_luma, edge.max_luma, edge.mean_chroma
        ),
    );
}

#[test]
fn edge_glow_frame_zero_intensity_invisible() {
    let mut s_bg = Stage::new().bg(Color::from_hex("#09090B"));
    let bg = render_rgba(320, 180, &mut s_bg, 0.0);

    let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
    let frame = EdgeGlowFrame::new().size(1100.0, 620.0);
    frame.intensity.set_initial(0.0);
    stage.add(frame);
    let img = render_rgba(320, 180, &mut stage, 0.0);
    assert_visual(
        "edge_glow_zero_intensity",
        bg.diff(&img, &Roi::Full).max_abs_rgb <= 2,
        &img,
        Some(&bg),
        "EdgeGlowFrame intensity=0 leaked pixels",
    );
}

// --- Paper cutout world on GPU ---

#[test]
fn paper_world_chalkboard_and_cream_distinct_luminance() {
    let render_surf = |s: PaperSurface| {
        let mut stage = Stage::new().bg(Color::BLACK);
        stage.add(PaperBackdrop::new(s).size(1920.0, 1080.0));
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let dark = render_surf(PaperSurface::Chalkboard);
    let light = render_surf(PaperSurface::Cream);
    assert_visual(
        "paper_backdrop_luminance",
        light.stats(&Roi::Full).mean_luma > dark.stats(&Roi::Full).mean_luma + 0.50,
        &light,
        Some(&dark),
        "PaperBackdrop Cream not brighter than Chalkboard",
    );
}

#[test]
fn paper_world_composed_stickman_card_caption_on_gpu() {
    let mut stage = Stage::new().bg(Color::from_hex("#23272B"));
    stage.add(PaperBackdrop::new(PaperSurface::Cream).size(1920.0, 1080.0).pos(0.0, 0.0, -40.0));
    stage.add(PaperStickman::new(PaperPose::Celebrate).pos(-340.0, 40.0, 0.0));
    stage.add(PaperCard::new().pos(220.0, -20.0, 10.0));
    stage.add(PaperCaption::new("Hello Paper World").pos(0.0, 340.0, 20.0));
    let f = render_oracle(320, 180, &mut stage, 0.25);
    assert!(f.hdr.all_finite());
    assert!(f.img.stats(&Roi::Full).std_luma > 0.06);
}

// --- Pairwise cross-feature combinations ---

#[test]
fn combo_3layer_sandwich_ribbon_glass_uicard_with_bokeh() {
    // Exact Bebou studio hero stack: LightRibbon3D (far) + LiquidGlass3D (mid/focus) + UiCard (focus) + Cinema Bokeh.
    let mut stage = Stage::new().bg(Color::from_hex("#06122E"));
    stage.camera.set_aperture(1.8);
    stage.camera.set_focus_distance(1000.0);
    stage.camera.set_bokeh(CameraBokeh::default().max_radius(48.0));
    stage.add(
        LightRibbon3D::new(LightRibbon3DOptions {
            mode: LightRibbonMode::Aurora,
            width: 2400.0,
            height: 1400.0,
            intensity: 1.3,
            ..Default::default()
        })
        .pos(0.0, 0.0, -520.0),
    );
    stage.add(
        LiquidGlass3D::new(LiquidGlass3DOptions {
            material: LiquidGlassMaterial::ObsidianGlass,
            width: 520.0,
            height: 360.0,
            depth: 56.0,
            corner_radius: 36.0,
            layout: Some(LiquidGlassLayout::None),
            ..Default::default()
        })
        .pos(0.0, 0.0, -28.0),
    );
    stage.add(
        UiCard::new(
            ui::col()
                .children([
                    ui::text("ESP32-S3 Specs").size(34.0).bold().color("#FFFFFF"),
                    ui::text("Dual-Core 240MHz · 512KB SRAM").size(20.0).color("#93C5FD"),
                ])
                .full_size()
                .center()
                .gap(12.0)
                .radius(36.0)
                .border(2.0, Color::from_hex("#38BDF8")),
        )
        .size(520.0, 360.0)
        .pos(0.0, 0.0, 4.0),
    );
    let f = render_oracle(480, 270, &mut stage, 0.2);
    assert!(f.hdr.all_finite());
    assert!(f.bokeh_ran);
    let coc = f.coc.as_ref().expect("CoC buffer expected");
    let center_coc = coc
        .mean_channel(
            &Roi::Rect {
                x: coc.w / 2 - 12,
                y: coc.h / 2 - 8,
                w: 24,
                h: 16,
            },
            0,
        )
        .abs();
    assert_visual(
        "combo_3layer_sandwich",
        center_coc < 2.0 && f.img.stats(&Roi::Full).max_luma > 0.50,
        &f.img,
        None,
        format!("3-layer sandwich focal CoC={center_coc:.2}"),
    );
}

macro_rules! combo_glass_x_look {
    ($name:ident, $look:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new()
                .bg(Color::from_hex("#0F172A"))
                .set_look($look);
            stage.add(
                UiCard::new(ui::box_().full_size().bg(Color::from_hex("#2563EB")))
                    .size(1600.0, 900.0)
                    .pos(0.0, 0.0, -320.0),
            );
            stage.add(
                LiquidGlass3D::new(LiquidGlass3DOptions {
                    material: LiquidGlassMaterial::Liquid,
                    width: 480.0,
                    height: 480.0,
                    layout: Some(LiquidGlassLayout::Die),
                    title: Some("G".to_string()),
                    ..Default::default()
                })
                .rot(-8.0, 14.0, 0.0),
            );
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite());
            assert!(f.img.stats(&Roi::Full).std_luma > 0.02);
        }
    };
}

combo_glass_x_look!(combo_glass_x_spatial_glass, SpatialGlassLook::new());
combo_glass_x_look!(combo_glass_x_macro_screen, MacroScreenLook::new());
combo_glass_x_look!(combo_glass_x_dither, DitherLook::new().palette(DitherPalette::Blueprint));
combo_glass_x_look!(combo_glass_x_ascii, AsciiLook::new());
combo_glass_x_look!(combo_glass_x_halftone, HalftoneLook::new());
combo_glass_x_look!(combo_glass_x_pixel, PixelLook::new().palette(PixelPalette::Pico8).virtual_height(90));

macro_rules! combo_dither_wave_x_look {
    ($name:ident, $look:expr) => {
        #[test]
        fn $name() {
            let mut stage = Stage::new()
                .bg(Color::from_hex("#09090B"))
                .set_look($look);
            stage.add(dw_card(0.5, DitherWaveOrigin::Center, DitherWavePalette::Iridescent));
            let f = render_oracle(320, 180, &mut stage, 0.0);
            assert!(f.hdr.all_finite());
            assert!(f.img.stats(&Roi::Full).std_luma > 0.02);
        }
    };
}

combo_dither_wave_x_look!(combo_dw_x_spatial_glass, SpatialGlassLook::new());
combo_dither_wave_x_look!(combo_dw_x_macro_screen, MacroScreenLook::new());
combo_dither_wave_x_look!(combo_dw_x_dither, DitherLook::new());
combo_dither_wave_x_look!(combo_dw_x_ascii, AsciiLook::new());
combo_dither_wave_x_look!(combo_dw_x_halftone, HalftoneLook::new());
combo_dither_wave_x_look!(combo_dw_x_pixel, PixelLook::new().palette(PixelPalette::Snes).virtual_height(90));

#[test]
fn combo_studio_floor_on_light_bg_casts_ground_shadow() {
    let make = |with_floor: bool| {
        let mut stage = Stage::new().bg(Color::from_hex("#F5F5F7"));
        if with_floor {
            stage = stage.floor(StudioFloorOptions {
                y: -220.0,
                shadow_opacity: 0.65,
                ..Default::default()
            });
        }
        stage.camera.set_pos(0.0, 200.0, 1100.0);
        stage.camera.set_target(0.0, -60.0, 0.0);
        stage.add(
            UiCard::new(ui::box_().full_size().radius(20.0).bg(Color::from_hex("#1D1D1F")))
                .size(440.0, 260.0)
                .pos(0.0, -20.0, 0.0)
                .cast_shadow(true),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let no_fl = make(false);
    let fl = make(true);
    let floor_band = Roi::Rect { x: 80, y: 120, w: 160, h: 40 };
    assert_visual(
        "studio_floor_light_bg_shadow",
        no_fl.stats(&floor_band).mean_luma - fl.stats(&floor_band).mean_luma > 0.02,
        &fl,
        Some(&no_fl),
        format!(
            "StudioFloor did not cast ground shadow: no_fl={:.3}, fl={:.3}",
            no_fl.stats(&floor_band).mean_luma,
            fl.stats(&floor_band).mean_luma
        ),
    );
}

#[test]
fn combo_studio_floor_on_dark_bg_finite() {
    let mut stage = Stage::new()
        .bg(Color::from_hex("#09090B"))
        .floor(StudioFloorOptions {
            y: 220.0,
            ..Default::default()
        });
    stage.camera.set_pos(0.0, -160.0, 1200.0);
    stage.add(
        UiCard::new(ui::box_().full_size().radius(20.0).bg(Color::from_hex("#38BDF8")))
            .size(420.0, 240.0)
            .pos(0.0, -20.0, 0.0)
            .cast_shadow(true),
    );
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    assert!(f.img.stats(&Roi::Full).max_luma > 0.35);
}

#[test]
fn combo_transparent_stage_bg_renders_clean_black_outside_card() {
    // Video encoder output is opaque alpha=255 (`tonemap.wgsl`), so `Color::TRANSPARENT`
    // stage bg must produce clean zero-RGB black outside the card with all-finite HDR.
    let mut stage = Stage::new().bg(Color::TRANSPARENT);
    stage.add(
        UiCard::new(ui::box_().full_size().radius(24.0).bg(Color::from_hex("#F97316")))
            .size(400.0, 240.0),
    );
    let f = render_oracle(320, 180, &mut stage, 0.0);
    assert!(f.hdr.all_finite());
    let corner = f.img.stats(&Roi::Rect { x: 4, y: 4, w: 20, h: 20 });
    let center = f.img.stats(&Roi::Rect { x: 145, y: 78, w: 30, h: 24 });
    assert_visual(
        "transparent_stage_bg_clean_corners",
        corner.max_luma < 0.02 && center.mean_rgba[0] > 200.0,
        &f.img,
        None,
        format!("transparent stage bg corrupted: corner max_luma={:.3}, center={:?}", corner.max_luma, center.mean_rgba),
    );
}

#[test]
fn combo_camera_fly_to_orbit_determinism() {
    let build = || {
        let mut stage = Stage::new().bg(Color::from_hex("#0F172A"));
        stage.add(
            LiquidGlass3D::new(LiquidGlass3DOptions {
                material: LiquidGlassMaterial::Clear,
                width: 440.0,
                height: 340.0,
                layout: Some(LiquidGlassLayout::Die),
                title: Some("D".to_string()),
                ..Default::default()
            }),
        );
        let cam = stage.camera.clone();
        stage.act(|a| {
            a.run(cam.fly_to(
                CameraPose::new().pos(260.0, -140.0, 960.0).roll(8.0),
                1.0.s().in_out_cubic(),
            ));
        });
        stage
    };
    let mut s1 = build();
    let mut s2 = build();
    let a = render_rgba(320, 180, &mut s1, 0.55);
    let b = render_rgba(320, 180, &mut s2, 0.55);
    assert_visual(
        "camera_fly_to_determinism",
        a.diff(&b, &Roi::Full).max_abs_rgb == 0,
        &b,
        Some(&a),
        "rendering identical frame twice was non-deterministic",
    );
}

#[test]
fn combo_motion_blur_shutter_angle_smears_fast_moving_card() {
    let make = |shutter: f64| {
        let mut stage = Stage::new().bg(Color::from_hex("#09090B"));
        stage.camera.set_shutter_angle(shutter);
        let card = UiCard::new(ui::box_().full_size().bg(Color::WHITE))
            .size(160.0, 220.0)
            .pos(-700.0, 0.0, 0.0);
        stage.add(card.clone());
        stage.act(|a| {
            a.run(card.x.to(700.0, 0.15.s().linear()));
        });
        crate::gpu_pool::render_rgba_at(320, 180, &mut stage, 0.075, Some(0.058), 5)
    };
    let sharp = make(0.0);
    let blurred = make(180.0);
    let d = sharp.diff(&blurred, &Roi::Full);
    assert_visual(
        "motion_blur_shutter_smear",
        d.max_abs_rgb >= 8,
        &blurred,
        Some(&sharp),
        format!("shutter_angle(180) did not smear fast-moving card: max_abs_rgb={}", d.max_abs_rgb),
    );
}
