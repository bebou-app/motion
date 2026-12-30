//! Metal GPU visual invariants for all 6 post-process Looks (`SpatialGlass`, `MacroScreen`,
//! `Dither`, `Ascii`, `Halftone`, `Pixel`), palette closure, CRT geometry, `ToneMapMode`,
//! and `stylize = false` overlay isolation (including special GPU nodes).

use bebou_motion::blocks::DitherWaveCardOptions;
use bebou_motion::looks::{AMBER_P3_PALETTE, GAMEBOY_PALETTE, GREEN_P1_PALETTE, PICO8_PALETTE};
use bebou_motion::prelude::*;

use crate::gpu_pool::{render_oracle, render_rgba};
use crate::oracle::{Roi, assert_visual};

fn rich_test_stage() -> Stage {
    let mut stage = Stage::new().bg(Color::from_hex("#18181B"));
    let card = UiCard::new(
        ui::row()
            .children([
                ui::box_().width(180.0).height(320.0).bg(Color::from_hex("#09090B")),
                ui::box_().width(180.0).height(320.0).bg(Color::from_hex("#EF4444")),
                ui::box_().width(180.0).height(320.0).bg(Color::from_hex("#22C55E")),
                ui::box_().width(180.0).height(320.0).bg(Color::from_hex("#38BDF8")),
                ui::box_().width(180.0).height(320.0).bg(Color::from_hex("#F8FAFC")),
            ])
            .full_size()
            .center(),
    )
    .size(960.0, 360.0);
    stage.add(card);
    stage
}

macro_rules! look_mix_identity_and_continuity_tests {
    ($id_name:ident, $cont_name:ident, $look_fn:expr) => {
        #[test]
        fn $id_name() {
            let mut s_bare = rich_test_stage();
            let bare = render_rgba(320, 180, &mut s_bare, 0.0);

            let make_look: fn(f64) -> Look = $look_fn;
            let mut s_zero = rich_test_stage().set_look(make_look(0.0));
            let zero = render_rgba(320, 180, &mut s_zero, 0.0);

            let d = bare.diff(&zero, &Roi::Full);
            assert_visual(
                stringify!($id_name),
                d.mean_abs_rgb < 2.5,
                &zero,
                Some(&bare),
                format!("look(mix=0.0) diverged from bare stage: mean_abs_rgb={:.2}", d.mean_abs_rgb),
            );
        }

        #[test]
        fn $cont_name() {
            let make_look: fn(f64) -> Look = $look_fn;
            let mut s0 = rich_test_stage().set_look(make_look(0.0));
            let mut s5 = rich_test_stage().set_look(make_look(0.5));
            let mut s1 = rich_test_stage().set_look(make_look(1.0));
            let i0 = render_rgba(320, 180, &mut s0, 0.0);
            let i5 = render_rgba(320, 180, &mut s5, 0.0);
            let i1 = render_rgba(320, 180, &mut s1, 0.0);
            let d01 = i0.diff(&i1, &Roi::Full).mean_abs_rgb;
            let d05 = i0.diff(&i5, &Roi::Full).mean_abs_rgb;
            let d51 = i5.diff(&i1, &Roi::Full).mean_abs_rgb;
            assert_visual(
                stringify!($cont_name),
                d01 > 3.0 && d05 > 1.0 && d51 > 1.0 && d05 < d01 && d51 < d01,
                &i5,
                Some(&i1),
                format!(
                    "mix=0.5 not cleanly between 0 and 1: d(0,1)={d01:.2}, d(0,0.5)={d05:.2}, d(0.5,1)={d51:.2}"
                ),
            );
        }
    };
}

look_mix_identity_and_continuity_tests!(
    look_spatial_glass_mix0_identity,
    look_spatial_glass_mix05_continuity,
    |m| SpatialGlassLook::new().mix(m).bloom(0.9, 0.4, 1.4).tint(Color::from_hex("#93C5FD")).into()
);
look_mix_identity_and_continuity_tests!(
    look_macro_screen_mix0_identity,
    look_macro_screen_mix05_continuity,
    |m| MacroScreenLook::new().mix(m).vignette(1.1).bloom(0.8, 0.4, 1.3).into()
);
look_mix_identity_and_continuity_tests!(
    look_dither_mix0_identity,
    look_dither_mix05_continuity,
    |m| DitherLook::new().mix(m).palette(DitherPalette::Mac1Bit).into()
);
look_mix_identity_and_continuity_tests!(
    look_ascii_mix0_identity,
    look_ascii_mix05_continuity,
    |m| AsciiLook::new().mix(m).into()
);
look_mix_identity_and_continuity_tests!(
    look_halftone_mix0_identity,
    look_halftone_mix05_continuity,
    |m| HalftoneLook::new().mix(m).into()
);
look_mix_identity_and_continuity_tests!(
    look_pixel_mix0_identity,
    look_pixel_mix05_continuity,
    |m| PixelLook::new().mix(m).palette(PixelPalette::Gameboy).virtual_height(90).into()
);

// --- DitherLook palette closure across modes & palettes ---

macro_rules! dither_closure_test {
    ($name:ident, $mode:expr, $pal:expr) => {
        #[test]
        fn $name() {
            let pal = $pal;
            let stops = pal.colors();
            let mut stage = rich_test_stage().set_look(DitherLook::new().mode($mode).palette(pal).cell_size(2.0));
            let img = render_rgba(320, 180, &mut stage, 0.0);
            let max_dist = img.max_palette_distance(&Roi::Full, &stops);
            assert_visual(
                stringify!($name),
                max_dist < 8.0,
                &img,
                None,
                format!("DitherLook leaked non-palette color: max_dist={max_dist:.2}"),
            );
        }
    };
}

dither_closure_test!(dither_bayer2_mac1bit_closure, DitherMode::Bayer2, DitherPalette::Mac1Bit);
dither_closure_test!(dither_bayer4_mac1bit_closure, DitherMode::Bayer4, DitherPalette::Mac1Bit);
dither_closure_test!(dither_bayer8_mac1bit_closure, DitherMode::Bayer8, DitherPalette::Mac1Bit);
dither_closure_test!(dither_bluenoise_mac1bit_closure, DitherMode::BlueNoise, DitherPalette::Mac1Bit);
dither_closure_test!(dither_bayer4_nothing_red_closure, DitherMode::Bayer4, DitherPalette::NothingRed);
dither_closure_test!(dither_bayer4_blueprint_closure, DitherMode::Bayer4, DitherPalette::Blueprint);
dither_closure_test!(dither_bayer4_paper_ink_closure, DitherMode::Bayer4, DitherPalette::PaperInk);
dither_closure_test!(
    dither_bayer8_custom_closure,
    DitherMode::Bayer8,
    DitherPalette::Custom(vec![
        Color::from_hex("#111827"),
        Color::from_hex("#F97316"),
        Color::from_hex("#FEF3C7"),
    ])
);

// --- PixelLook palettes & CRT ---

macro_rules! pixel_palette_closure_test {
    ($name:ident, $pal:expr, $stops:expr) => {
        #[test]
        fn $name() {
            let mut stage = rich_test_stage().set_look(
                PixelLook::new()
                    .palette($pal)
                    .virtual_height(90)
                    .outline(0.0)
                    .crt_enabled(false),
            );
            let img = render_rgba(320, 180, &mut stage, 0.0);
            let max_dist = img.max_palette_distance(&Roi::Full, &$stops);
            assert_visual(
                stringify!($name),
                max_dist < 10.0,
                &img,
                None,
                format!("PixelLook({:?}) leaked non-palette color: max_dist={max_dist:.2}", $pal),
            );
        }
    };
}

pixel_palette_closure_test!(pixel_gameboy_closure, PixelPalette::Gameboy, GAMEBOY_PALETTE);
pixel_palette_closure_test!(pixel_amber_p3_closure, PixelPalette::AmberP3, AMBER_P3_PALETTE);
pixel_palette_closure_test!(pixel_green_p1_closure, PixelPalette::GreenP1, GREEN_P1_PALETTE);
pixel_palette_closure_test!(pixel_pico8_closure, PixelPalette::Pico8, PICO8_PALETTE);

#[test]
fn pixel_snes_and_none_palettes_finite_and_quantized() {
    let mut s_none = rich_test_stage().set_look(PixelLook::new().palette(PixelPalette::None).virtual_height(90));
    let mut s_snes = rich_test_stage().set_look(PixelLook::new().palette(PixelPalette::Snes).virtual_height(90));
    let f0 = render_oracle(320, 180, &mut s_none, 0.0);
    let f1 = render_oracle(320, 180, &mut s_snes, 0.0);
    assert!(f0.hdr.all_finite() && f1.hdr.all_finite());
    assert!(f0.img.diff(&f1.img, &Roi::Full).max_abs_rgb >= 4);
}

#[test]
fn pixel_crt_darkens_curved_corners_and_modulates_scanlines() {
    let mut s_flat = rich_test_stage().set_look(PixelLook::new().virtual_height(90).crt_enabled(false));
    let mut s_crt = rich_test_stage().set_look(
        PixelLook::new()
            .virtual_height(90)
            .crt(CrtOptions {
                enabled: true,
                scanlines: 0.65,
                mask: 0.45,
                curvature: 0.22,
                bloom: 0.25,
            }),
    );
    let flat = render_rgba(320, 180, &mut s_flat, 0.0);
    let crt = render_rgba(320, 180, &mut s_crt, 0.0);
    let corner_flat = flat.stats(&Roi::Rect { x: 0, y: 0, w: 12, h: 12 }).mean_luma;
    let corner_crt = crt.stats(&Roi::Rect { x: 0, y: 0, w: 12, h: 12 }).mean_luma;
    let d_center = flat.diff(&crt, &Roi::Rect { x: 80, y: 50, w: 160, h: 80 });
    assert_visual(
        "pixel_crt_curvature_and_scanlines",
        corner_crt <= corner_flat && d_center.mean_abs_rgb > 4.0,
        &crt,
        Some(&flat),
        format!(
            "CRT effect missing: corner flat={corner_flat:.3} vs crt={corner_crt:.3}, center diff={:.2}",
            d_center.mean_abs_rgb
        ),
    );
}

// --- AsciiLook 3 color modes ---

#[test]
fn ascii_mono_tinted_source_modes_distinct_and_edge_responsive() {
    let render_mode = |mode: AsciiColorMode| {
        let mut stage = rich_test_stage().set_look(
            AsciiLook::new()
                .color_mode(mode)
                .cell_size(8.0)
                .fg_color(Color::from_hex("#22C55E"))
                .bg_color(Color::from_hex("#09090B")),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let mono = render_mode(AsciiColorMode::Mono);
    let tinted = render_mode(AsciiColorMode::Tinted);
    let source = render_mode(AsciiColorMode::Source);

    // Source mode must preserve red stripe redness better than Mono (which forces green fg).
    let red_roi = Roi::Rect { x: 105, y: 65, w: 30, h: 50 };
    let r_mono = mono.stats(&red_roi).mean_rgba[0];
    let r_src = source.stats(&red_roi).mean_rgba[0];
    assert_visual(
        "ascii_color_modes",
        r_src > r_mono + 12.0 && mono.diff(&tinted, &Roi::Full).max_abs_rgb >= 4,
        &source,
        Some(&mono),
        format!("ASCII modes failed: red_src={r_src:.1} vs red_mono={r_mono:.1}"),
    );
}

// --- HalftoneLook ---

#[test]
fn halftone_duotone_vs_source_and_luminance_ramp() {
    let mut s_duo = rich_test_stage().set_look(
        HalftoneLook::new()
            .color_mode(HalftoneColorMode::Duotone)
            .cell_size(6.0),
    );
    let mut s_src = rich_test_stage().set_look(
        HalftoneLook::new()
            .color_mode(HalftoneColorMode::Source)
            .cell_size(6.0),
    );
    let duo = render_rgba(320, 180, &mut s_duo, 0.0);
    let src = render_rgba(320, 180, &mut s_src, 0.0);

    // Dark left strip must be darker than bright right strip under Duotone halftone.
    let l_dark = duo.stats(&Roi::Rect { x: 75, y: 65, w: 28, h: 50 }).mean_luma;
    let l_bright = duo.stats(&Roi::Rect { x: 215, y: 65, w: 28, h: 50 }).mean_luma;
    let card_roi = Roi::Rect { x: 70, y: 50, w: 180, h: 80 };
    assert_visual(
        "halftone_duotone_and_source",
        l_bright > l_dark + 0.20 && duo.diff(&src, &card_roi).mean_abs_rgb > 10.0,
        &duo,
        Some(&src),
        format!("Halftone failed: l_dark={l_dark:.3}, l_bright={l_bright:.3}"),
    );
}

// --- SpatialGlassLook & MacroScreenLook optical controls ---

#[test]
fn spatial_glass_look_bloom_adds_glow_outside_emissive_card() {
    let make = |bloom: f64| {
        let mut stage = Stage::new()
            .bg(Color::from_hex("#050508"))
            .set_look(SpatialGlassLook::new().bloom(bloom, 0.4, 1.5).rim_specular(0.0));
        stage.add(
            UiCard::new(ui::box_().full_size().bg(Color::WHITE))
                .size(200.0, 200.0)
                .emissive(3.5),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let off = make(0.0);
    let on = make(1.4);
    let halo = Roi::RoundedRectRing {
        x: 135.0,
        y: 65.0,
        w: 50.0,
        h: 50.0,
        r: 0.0,
        pad_in: 6.0,
        pad_out: 24.0,
    };
    assert_visual(
        "spatial_glass_bloom_glow",
        on.stats(&halo).mean_luma > off.stats(&halo).mean_luma + 0.03,
        &on,
        Some(&off),
        format!(
            "SpatialGlass bloom did not illuminate halo: off={:.4}, on={:.4}",
            off.stats(&halo).mean_luma,
            on.stats(&halo).mean_luma
        ),
    );
}

#[test]
fn spatial_glass_look_anamorphic_streak_horizontal() {
    let make = |streak: f64| {
        let mut stage = Stage::new()
            .bg(Color::from_hex("#050508"))
            .set_look(
                SpatialGlassLook::new()
                    .bloom(0.0, 0.5, 1.0)
                    .anamorphic_streak(streak),
            );
        stage.add(
            UiCard::new(ui::box_().full_size().radius(999.0).bg(Color::WHITE))
                .size(90.0, 90.0)
                .emissive(4.5),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let off = make(0.0);
    let on = make(2.0);
    let wing = Roi::Rect { x: 85, y: 84, w: 45, h: 12 };
    assert_visual(
        "spatial_glass_anamorphic_streak",
        on.stats(&wing).mean_luma > off.stats(&wing).mean_luma + 0.015,
        &on,
        Some(&off),
        format!(
            "anamorphic_streak had no horizontal wing: off={:.4}, on={:.4}",
            off.stats(&wing).mean_luma,
            on.stats(&wing).mean_luma
        ),
    );
}

#[test]
fn macro_screen_glitch_and_vignette_effects() {
    let mut s_clean = rich_test_stage().set_look(MacroScreenLook::new().glitch(0.0).ambient_tear(0.0).vignette(0.0).grain(0.0));
    let mut s_glitch = rich_test_stage().set_look(MacroScreenLook::new().glitch(0.95).ambient_tear(0.5).vignette(0.0).grain(0.0));
    let mut s_vig = rich_test_stage().set_look(MacroScreenLook::new().glitch(0.0).ambient_tear(0.0).vignette(1.4).grain(0.0));
    let clean = render_rgba(320, 180, &mut s_clean, 0.42);
    let glitch = render_rgba(320, 180, &mut s_glitch, 0.42);
    let vig = render_rgba(320, 180, &mut s_vig, 0.42);

    let d_glitch = clean.diff(&glitch, &Roi::Full);
    let corner = Roi::Rect { x: 4, y: 4, w: 20, h: 20 };
    assert_visual(
        "macro_screen_glitch_and_vignette",
        d_glitch.changed_frac > 0.08 && vig.stats(&corner).mean_luma < clean.stats(&corner).mean_luma,
        &glitch,
        Some(&clean),
        format!(
            "MacroScreen glitch/vignette failed: glitch changed={:.3}, corner clean={:.3} vs vig={:.3}",
            d_glitch.changed_frac,
            clean.stats(&corner).mean_luma,
            vig.stats(&corner).mean_luma
        ),
    );
}

// --- ToneMapMode ---

#[test]
fn tone_map_agx_and_aces_desaturate_hdr_highlights_unlike_none() {
    let render_tm = |tm: ToneMapMode| {
        let mut stage = Stage::new()
            .bg(Color::from_hex("#050508"))
            .tone_map(tm);
        stage.add(
            UiCard::new(ui::box_().full_size().bg(Color::from_hex("#FF2020")))
                .size(400.0, 300.0)
                .emissive(8.0),
        );
        render_rgba(320, 180, &mut stage, 0.0)
    };
    let none = render_tm(ToneMapMode::None);
    let agx = render_tm(ToneMapMode::Agx);
    let aces = render_tm(ToneMapMode::Aces);
    let center = Roi::Rect { x: 140, y: 75, w: 40, h: 30 };
    let c_none = none.stats(&center).mean_rgba;
    let c_agx = agx.stats(&center).mean_rgba;
    let c_aces = aces.stats(&center).mean_rgba;
    // Under ToneMapMode::None, pure HDR red clips hard to ~(255, 32, 32) while AgX/ACES desaturate
    // toward warm white (lifting G and B channels significantly).
    assert_visual(
        "tone_map_hdr_highlight_desaturation",
        c_agx[1] > c_none[1] + 20.0 && c_aces[1] > c_none[1] + 15.0,
        &agx,
        Some(&none),
        format!("HDR highlight desaturation failed: none={c_none:?}, agx={c_agx:?}, aces={c_aces:?}"),
    );
}

// --- stylize = false isolation (incl. special GPU node preservation fix!) ---

#[test]
fn stylize_false_ui_card_preserves_magenta_over_dither_look() {
    let mut stage = rich_test_stage().set_look(DitherLook::new().palette(DitherPalette::Mac1Bit));
    stage.add(
        UiCard::new(ui::box_().full_size().bg(Color::from_hex("#FF00FF")))
            .size(280.0, 180.0)
            .pos(0.0, 0.0, 40.0)
            .stylize(false),
    );
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let center = img.stats(&Roi::Rect { x: 145, y: 78, w: 30, h: 24 }).mean_rgba;
    assert_visual(
        "stylize_false_preserves_magenta_over_dither",
        center[0] > 220.0 && center[1] < 40.0 && center[2] > 220.0,
        &img,
        None,
        format!("stylize=false magenta card was corrupted by DitherLook: {center:?}"),
    );
}

#[test]
fn stylize_false_ui_card_preserves_color_over_pixel_gameboy() {
    let mut stage = rich_test_stage().set_look(PixelLook::new().palette(PixelPalette::Gameboy).virtual_height(90));
    stage.add(
        UiCard::new(ui::box_().full_size().bg(Color::from_hex("#FF00FF")))
            .size(280.0, 180.0)
            .pos(0.0, 0.0, 40.0)
            .stylize(false),
    );
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let center = img.stats(&Roi::Rect { x: 145, y: 78, w: 30, h: 24 }).mean_rgba;
    assert_visual(
        "stylize_false_preserves_magenta_over_pixel",
        center[0] > 220.0 && center[1] < 40.0 && center[2] > 220.0,
        &img,
        None,
        format!("stylize=false card corrupted by PixelLook: {center:?}"),
    );
}

#[test]
fn stylize_false_liquid_glass_not_dropped_under_dither_look() {
    // Regression test for our `gpu/mod.rs` fix: previously special GPU nodes with `stylize=false`
    // were moved out of `stage_indices` into `overlay_indices` and skipped by the overlay pass!
    let mut s_bg = Stage::new()
        .bg(Color::from_hex("#0F172A"))
        .set_look(DitherLook::new().palette(DitherPalette::Mac1Bit));
    let bg = render_rgba(320, 180, &mut s_bg, 0.0);

    let mut stage = Stage::new()
        .bg(Color::from_hex("#0F172A"))
        .set_look(DitherLook::new().palette(DitherPalette::Mac1Bit));
    stage.add(
        LiquidGlass3D::new(LiquidGlass3DOptions {
            material: LiquidGlassMaterial::Chrome,
            width: 480.0,
            height: 480.0,
            layout: Some(LiquidGlassLayout::None),
            ..Default::default()
        })
        .into_node()
        .stylize(false),
    );
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let d = bg.diff(&img, &Roi::Rect { x: 115, y: 45, w: 90, h: 90 });
    assert_visual(
        "stylize_false_liquid_glass_not_dropped",
        d.changed_frac > 0.30,
        &img,
        Some(&bg),
        format!("stylize=false LiquidGlass3D was silently dropped! changed_frac={:.3}", d.changed_frac),
    );
}

#[test]
fn stylize_false_dither_wave_card_not_dropped_under_pixel_look() {
    let mut s_bg = Stage::new()
        .bg(Color::from_hex("#09090B"))
        .set_look(PixelLook::new().palette(PixelPalette::Gameboy).virtual_height(90));
    let bg = render_rgba(320, 180, &mut s_bg, 0.0);

    let mut stage = Stage::new()
        .bg(Color::from_hex("#09090B"))
        .set_look(PixelLook::new().palette(PixelPalette::Gameboy).virtual_height(90));
    stage.add(
        DitherWaveCard::new(DitherWaveCardOptions {
            width: 500.0,
            height: 340.0,
            progress: 0.5,
            ..DitherWaveCardOptions::new(
                ui::box_().full_size().bg(Color::WHITE),
                ui::box_().full_size().bg(Color::from_hex("#38BDF8")),
            )
        })
        .into_node()
        .stylize(false),
    );
    let img = render_rgba(320, 180, &mut stage, 0.0);
    let d = bg.diff(&img, &Roi::Rect { x: 105, y: 45, w: 110, h: 90 });
    assert_visual(
        "stylize_false_dither_wave_not_dropped",
        d.changed_frac > 0.30,
        &img,
        Some(&bg),
        format!("stylize=false DitherWaveCard was silently dropped! changed_frac={:.3}", d.changed_frac),
    );
}
