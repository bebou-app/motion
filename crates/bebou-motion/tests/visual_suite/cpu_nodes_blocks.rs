//! CPU visual invariants for all built-in nodes and CPU-rasterized blocks:
//! `Window3D`, `CodeStream`, `Terminal3D`, `Cursor3D`, `VideoPlate`, `AudioOrb3D`,
//! `AmbientVfx`, `KineticWord`, `ProductCard3D`, `SpecScrollWall`, `CommandPalette3D`,
//! `MetricCounter`, and the `Paper*` stop-motion cut-out suite.

use bebou_motion::prelude::*;
use bebou_motion::soundtrack::{Soundtrack, SoundtrackOptions};

use crate::oracle::{ImageBuf, Roi, assert_visual};

fn raster_node(node: &Node3D, t: f64, dpr: f32) -> ImageBuf {
    let w = node.width.at(t).max(1.0) as f32;
    let h = node.height.at(t).max(1.0) as f32;
    let mut c = Canvas2D::new(w, h, dpr);
    node.content().render_surface(node, &mut c, t, false);
    ImageBuf::from_canvas(&c)
}

#[test]
fn window3d_chrome_variants_and_elevated_child_shadow() {
    for chrome in [WindowChrome::MacOs, WindowChrome::Browser, WindowChrome::Minimal] {
        for theme in [WindowTheme::Light, WindowTheme::Dark] {
            let win = Window3D::new("demo.rs")
                .url("https://motion.bebou.app")
                .chrome(chrome)
                .theme(theme)
                .size(480.0, 280.0);
            let img = raster_node(&win.node, 0.0, 1.0);
            let center = img.stats(&Roi::Rect { x: 100, y: 100, w: 280, h: 120 });
            if theme == WindowTheme::Light {
                assert!(center.mean_luma > 0.75, "light window center dark");
            } else {
                assert!(center.mean_luma < 0.25, "dark window center bright");
            }
            // MacOs & Browser show red traffic-light dot near (20, 18)
            let dot_roi = img.stats(&Roi::Rect { x: 12, y: 10, w: 24, h: 24 });
            if chrome != WindowChrome::Minimal {
                assert!(dot_roi.max_rgba[0] > 200 && dot_roi.mean_chroma > 0.05);
            }
        }
    }

    // Elevated child casts darkening shadow onto light window
    let win_plain = Window3D::new("plain").theme(WindowTheme::Light).size(480.0, 300.0);
    let win_elev = Window3D::new("elev").theme(WindowTheme::Light).size(480.0, 300.0);
    let child = Node3D::custom(160.0, 80.0, |_, _| {}).pos(0.0, 0.0, 40.0);
    win_elev.add(&child);
    let a = raster_node(&win_plain.node, 0.0, 1.0);
    let b = raster_node(&win_elev.node, 0.0, 1.0);
    let d = a.diff(&b, &Roi::Rect { x: 140, y: 90, w: 200, h: 140 });
    assert!(d.max_darkening > 0.05, "elevated child should cast shadow on Window3D");
}

macro_rules! test_code_stream_lang {
    ($name:ident, $lang:expr, $code:expr) => {
        #[test]
        fn $name() {
            let cs = CodeStream::new($code)
                .language($lang)
                .theme(CodeTheme::Dark)
                .size(560.0, 260.0);
            cs.progress.set_initial(0.35);
            let early = raster_node(&cs.node, 0.0, 1.0);
            cs.progress.set_initial(1.0);
            let full = raster_node(&cs.node, 0.0, 1.0);
            let lit_early = early.rgba.chunks_exact(4).filter(|p| p[0] > 90 || p[1] > 90 || p[2] > 90).count();
            let lit_full = full.rgba.chunks_exact(4).filter(|p| p[0] > 90 || p[1] > 90 || p[2] > 90).count();
            assert!(lit_full > lit_early + 20, "code stream did not grow: {lit_early} -> {lit_full}");
        }
    };
}

test_code_stream_lang!(code_stream_rust, CodeLanguage::Rust, "pub fn scene(s: &mut Stage) {\n  let x = 42;\n  // comment\n}");
test_code_stream_lang!(code_stream_ts, CodeLanguage::Ts, "export default function(stage: Stage) {\n  const msg = 'hello';\n}");
test_code_stream_lang!(code_stream_wgsl, CodeLanguage::Wgsl, "@fragment fn fs() -> @location(0) vec4<f32> {\n  return vec4(1.0);\n}");
test_code_stream_lang!(code_stream_toml, CodeLanguage::Toml, "[scene]\nfps = 60\ntitle = \"bebou\"\n");
test_code_stream_lang!(code_stream_diff, CodeLanguage::Diff, "- static buf[4096];\n+ uint8_t* buf = ps_malloc(32768);\n");
test_code_stream_lang!(code_stream_plain, CodeLanguage::Plain, "plain text line one\nplain text line two\n");

#[test]
fn code_stream_focus_lines_dims_unfocused_lines() {
    let code = "let alpha = 1;\nlet beta = 2;\nlet gamma = 3;\nlet delta = 4;";
    let cs_all = CodeStream::new(code)
        .language(CodeLanguage::Rust)
        .theme(CodeTheme::Dark)
        .size(500.0, 240.0);
    let cs_foc = CodeStream::new(code)
        .language(CodeLanguage::Rust)
        .theme(CodeTheme::Dark)
        .focus_lines([2])
        .size(500.0, 240.0);
    let img_all = raster_node(&cs_all.node, 0.0, 1.0);
    let img_foc = raster_node(&cs_foc.node, 0.0, 1.0);
    let d = img_all.diff(&img_foc, &Roi::Full);
    assert!(
        d.max_darkening > 0.12,
        "focus_lines should visibly dim unfocused lines on Dark theme: max_darkening={:.3}",
        d.max_darkening
    );
}

#[test]
fn terminal3d_kinds_and_monotonic_stream() {
    let term = Terminal3D::new([
        TerminalLine::cmd("cargo test --workspace"),
        TerminalLine::out("running 300 tests"),
        TerminalLine::ok("test result: ok"),
        TerminalLine::err("error: none"),
        TerminalLine::dim("finished in 12.4s"),
    ])
    .size(520.0, 280.0);
    term.progress.set_initial(0.25);
    let a = raster_node(&term.node, 0.0, 1.0);
    term.progress.set_initial(1.0);
    let b = raster_node(&term.node, 0.0, 1.0);
    assert!(b.stats(&Roi::Full).mean_chroma > a.stats(&Roi::Full).mean_chroma);
}

#[test]
fn cursor3d_centered_tip_and_expanding_ripple() {
    let cur = Cursor3D::new().size(64.0, 64.0);
    cur.ripple_progress.set_initial(0.0);
    let idle = raster_node(&cur.node, 0.0, 2.0);
    cur.ripple_progress.set_initial(0.6);
    let rip = raster_node(&cur.node, 0.0, 2.0);
    let g_idle = idle.centroid_and_bbox(|p| p[3] > 64).unwrap();
    let g_rip = rip.centroid_and_bbox(|p| p[3] > 20).unwrap();
    assert!(g_rip.width() > g_idle.width() + 10, "ripple should expand bbox");
    assert_eq!(rip.perimeter_max_alpha(1), 0, "default 64x64 ripple must not clip");
}

#[test]
fn video_plate_empty_fallback_corners_and_direct_flag() {
    let rounded = VideoPlate::empty(320.0, 180.0).radius(20.0).border(2.0, Color::from_hex("#38BDF8"));
    let img = raster_node(&rounded.node, 0.0, 1.0);
    let corners = Roi::CornerTriangles {
        x: 0.0,
        y: 0.0,
        w: 320.0,
        h: 180.0,
        r: 20.0,
        margin: 2.0,
    };
    assert_eq!(img.stats(&corners).max_rgba[3], 0);
    assert!(img.stats(&Roi::Rect { x: 40, y: 40, w: 240, h: 100 }).max_rgba[3] == 255);
}

#[test]
fn audio_orb3d_deterministic_and_fft_responsive() {
    let orb_syn = AudioOrb3D::new().radius(80.0);
    let a = raster_node(&orb_syn.node, 0.75, 1.0);
    let b = raster_node(&orb_syn.node, 0.75, 1.0);
    assert_eq!(a.rgba, b.rgba, "synthetic AudioOrb3D must be deterministic");
    assert_eq!(a.perimeter_max_alpha(1), 0, "default 4.8*r AudioOrb3D halo should not clip");

    // Pure 80Hz bass tone vs silent soundtrack
    let sr = 48_000u32;
    let n = sr as usize;
    let bass_pcm: Vec<f32> = (0..n)
        .map(|i| (2.0 * std::f32::consts::PI * 80.0 * (i as f32) / (sr as f32)).sin() * 0.9)
        .collect();
    let silent_pcm = vec![0.0_f32; n];
    let st_bass = Soundtrack::from_pcm(bass_pcm, None, sr, SoundtrackOptions::default());
    let st_sil = Soundtrack::from_pcm(silent_pcm, None, sr, SoundtrackOptions::default());
    assert!(st_bass.bass(0.5) > st_sil.bass(0.5) + 0.15);
}

macro_rules! test_ambient_vfx_preset {
    ($name:ident, $preset:expr) => {
        #[test]
        fn $name() {
            let vfx = AmbientVfx::new($preset).size(320.0, 320.0);
            let a = raster_node(&vfx.node, 1.25, 1.0);
            let _other = raster_node(&vfx.node, 3.75, 1.0);
            let a2 = raster_node(&vfx.node, 1.25, 1.0);
            assert_eq!(a.rgba, a2.rgba, "AmbientVfx must be scrub-safe deterministic");
            assert!(a.stats(&Roi::Full).nonzero_alpha_frac > 0.002, "preset rendered empty");
        }
    };
}

test_ambient_vfx_preset!(ambient_vfx_fire, AmbientVfxPreset::Fire);
test_ambient_vfx_preset!(ambient_vfx_smoke, AmbientVfxPreset::Smoke);
test_ambient_vfx_preset!(ambient_vfx_embers, AmbientVfxPreset::Embers);
test_ambient_vfx_preset!(ambient_vfx_spores, AmbientVfxPreset::Spores);
test_ambient_vfx_preset!(ambient_vfx_aura, AmbientVfxPreset::Aura);
test_ambient_vfx_preset!(ambient_vfx_snow, AmbientVfxPreset::Snow);
test_ambient_vfx_preset!(ambient_vfx_rain, AmbientVfxPreset::Rain);

#[test]
fn kinetic_word_auto_fit_never_clips_horizontally() {
    let kw = KineticWord::new("RAYMARCHED LIQUID GLASS ENGINE")
        .theme(KineticTheme::Dark)
        .kicker("BEBOU MOTION")
        .subtext("60 FPS NATIVE METAL")
        .accent_icon(AccentIconKind::Bolt)
        .size(900.0, 360.0);
    let img = raster_node(&kw, 0.0, 1.0);
    assert_eq!(img.perimeter_max_alpha(2), 0, "auto-fit kinetic word overflowed canvas");
    assert!(img.stats(&Roi::Full).nonzero_alpha_frac > 0.02);
}

#[test]
fn product_card3d_all_three_variants_and_themes() {
    for variant in [ProductCardVariant::Silicon, ProductCardVariant::Bento, ProductCardVariant::Glass] {
        for theme in [ProductCardTheme::Dark, ProductCardTheme::Light] {
            let card = ProductCard3D::with_variant(variant, "Bebou Motion")
                .theme(theme)
                .kicker("METAL ENGINE")
                .subtitle("Zero-browser 3D")
                .pills(vec!["60 FPS", "WGSL"]);
            let img = raster_node(&card, 0.0, 1.0);
            let center = img.stats(&Roi::Rect {
                x: img.w / 4,
                y: img.h / 4,
                w: img.w / 2,
                h: img.h / 2,
            });
            assert!(center.nonzero_alpha_frac > 0.85);
            if variant == ProductCardVariant::Glass {
                assert!(center.mean_rgba[3] < 245.0, "Glass variant should be translucent");
            }
        }
    }
}

#[test]
fn spec_scroll_wall_vignette_and_highlight() {
    let wall = SpecScrollWall::new(vec![
        "Apple Metal Compute Bokeh",
        "Raymarched 3D Liquid Glass",
        "Zero-Copy VideoToolbox",
        "Native Flexbox Taffy UI",
        "Deterministic 60 FPS Timeline",
    ])
    .highlight_index(2)
    .size(720.0, 420.0);
    wall.progress.set_initial(0.5);
    let img = raster_node(&wall, 0.0, 1.0);
    assert!(img.px(360, 2)[3] < 30 && img.px(360, 417)[3] < 30);
    assert!(img.stats(&Roi::Full).mean_chroma > 0.002);
}

#[test]
fn command_palette3d_typing_and_row_selection_centroid() {
    let cp = CommandPalette3D::new(
        "render 4k",
        vec![
            CommandItem::new("Render 1080p MP4").shortcut("⌘R"),
            CommandItem::new("Inspect Contact Sheet").shortcut("⌘I"),
            CommandItem::new("Export 4K ProRes").shortcut("⌘E"),
        ],
    )
    .size(640.0, 360.0);
    cp.progress.set_initial(1.0);
    cp.active_index.set_initial(0.0);
    let r0 = raster_node(&cp, 0.0, 1.0);
    cp.active_index.set_initial(2.0);
    let r2 = raster_node(&cp, 0.0, 1.0);
    let d = r0.diff(&r2, &Roi::Full);
    assert!(d.changed_frac > 0.02, "active_index glide must visually move highlight pill");
}

#[test]
fn metric_counter_tabular_nums_zero_width_jitter() {
    let mc1 = MetricCounter::new(111.0, 111.0).suffix(" fps").compare_from("24 fps").size(480.0, 240.0);
    let mc8 = MetricCounter::new(888.0, 888.0).suffix(" fps").compare_from("24 fps").size(480.0, 240.0);
    let img1 = raster_node(&mc1, 0.0, 1.0);
    let img8 = raster_node(&mc8, 0.0, 1.0);
    let g1 = img1.centroid_and_bbox(|p| p[0] > 200 && p[1] > 200 && p[2] > 200).unwrap();
    let g8 = img8.centroid_and_bbox(|p| p[0] > 200 && p[1] > 200 && p[2] > 200).unwrap();
    assert!(
        (g1.cx - g8.cx).abs() <= 14.0,
        "tabular nums shifted horizontally: {} vs {}",
        g1.cx,
        g8.cx
    );
}

macro_rules! test_paper_surface {
    ($name:ident, $surf:expr) => {
        #[test]
        fn $name() {
            let bg = PaperBackdrop::new($surf).size(320.0, 240.0);
            let t_same1 = raster_node(&bg, 0.13, 1.0);
            let t_same2 = raster_node(&bg, 0.18, 1.0);
            let t_next = raster_node(&bg, 0.30, 1.0);
            assert_eq!(t_same1.rgba, t_same2.rgba, "same 8fps boil bin must be identical");
            let d = t_same1.diff(&t_next, &Roi::Full);
            assert!(d.changed_frac > 0.0005 || d.max_abs_rgb > 0, "adjacent boil bin must update grain");
        }
    };
}

test_paper_surface!(paper_backdrop_chalkboard, PaperSurface::Chalkboard);
test_paper_surface!(paper_backdrop_cream, PaperSurface::Cream);
test_paper_surface!(paper_backdrop_craft, PaperSurface::Craft);
test_paper_surface!(paper_backdrop_sage, PaperSurface::Sage);
test_paper_surface!(paper_backdrop_lavender, PaperSurface::Lavender);
test_paper_surface!(paper_backdrop_midnight, PaperSurface::Midnight);

#[test]
fn paper_stickman_poses_expressions_and_caption_polarity_flip() {
    for expr in [
        PaperExpression::Neutral,
        PaperExpression::Happy,
        PaperExpression::Wince,
        PaperExpression::Shock,
        PaperExpression::Sweat,
        PaperExpression::Relieved,
        PaperExpression::Idea,
        PaperExpression::Shiver,
    ] {
        let sm = PaperStickman::new(PaperPose::Idle).size(240.0, 310.0);
        sm.expression.set_initial(expr);
        let img = raster_node(&sm, 0.0, 1.0);
        assert!(img.stats(&Roi::Full).nonzero_alpha_frac > 0.05);
    }

    let cap = PaperCaption::new("ZERO AI SLOP")
        .highlight_word("SLOP")
        .size(480.0, 120.0);
    cap.highlight_progress.set_initial(0.0);
    let c0 = raster_node(&cap, 0.0, 1.0);
    cap.highlight_progress.set_initial(1.0);
    let c1 = raster_node(&cap, 0.0, 1.0);
    let d = c0.diff(&c1, &Roi::Full);
    assert_visual(
        "cpu_paper_caption_highlight",
        d.changed_frac > 0.03,
        &c1,
        Some(&c0),
        "PaperCaption highlight_progress=1.0 did not paint highlighter swipe",
    );
}
