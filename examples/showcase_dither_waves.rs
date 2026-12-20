//! Port of `examples/showcase-dither-waves.ts` (5.625s, 12 beats @ 128 BPM seamless loop).
//!
//! Exercises: `DitherWaveCard` before/after `UiNode` faces, all 4 named wave palettes
//! (`Iridescent`, `Bebou`, `Cobalt`, `Nothing`), all 3 `LightRibbon3D` modes
//! (`Silk`, `Flare`, `Aurora`) backdrop layers, and `SpatialGlassLook`.

use bebou_motion::prelude::*;

fn dot_matrix_check_svg() -> String {
    r##"<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none">
      <circle cx="4" cy="13" r="2.25" fill="#22C55E"/>
      <circle cx="8" cy="17" r="2.25" fill="#22C55E"/>
      <circle cx="12" cy="13" r="2.25" fill="#22C55E"/>
      <circle cx="16" cy="9" r="2.25" fill="#22C55E"/>
      <circle cx="20" cy="5" r="2.25" fill="#22C55E"/>
    </svg>"##
        .into()
}

fn dot_strip_svg(count: usize, lit: usize, lit_color: &str, dim_color: &str) -> String {
    let spacing = 17;
    let w = (count.saturating_sub(1)) * spacing + 12;
    let mut s = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="12" viewBox="0 0 {w} 12">"#
    );
    for i in 0..count {
        let cx = 6 + i * spacing;
        let fill = if i < lit { lit_color } else { dim_color };
        s.push_str(&format!(r#"<circle cx="{cx}" cy="6" r="4.3" fill="{fill}"/>"#));
    }
    s.push_str("</svg>");
    s
}

fn barcode_svg() -> String {
    let widths = [
        4, 2, 7, 3, 2, 5, 3, 8, 2, 4, 2, 6, 3, 2, 9, 2, 4, 3, 6, 2, 5, 2, 3, 8, 2, 4, 2, 5, 3, 7,
        2, 4, 6, 2, 3, 5, 2, 8, 3, 4, 2, 6,
    ];
    let mut x = 0;
    let mut rects = String::new();
    for (i, &bw) in widths.iter().enumerate() {
        let accent = i % 9 == 2 || i % 13 == 5;
        let fill = if accent {
            "#22C55E"
        } else if i % 3 == 0 {
            "#E4E4E7"
        } else {
            "#52525B"
        };
        let bh = if accent {
            38
        } else if i % 2 == 0 {
            32
        } else {
            24
        };
        let by = 38 - bh;
        rects.push_str(&format!(
            r#"<rect x="{x}" y="{by}" width="{bw}" height="{bh}" rx="1.2" fill="{fill}"/>"#
        ));
        x += bw + 5;
    }
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="{x}" height="40" viewBox="0 0 {x} 40">{rects}</svg>"#
    )
}

fn dark_card_shell(body: UiNode) -> UiNode {
    ui::col()
        .full_size()
        .radius(24.0)
        .border(1.0, Color::rgba(255, 255, 255, 0.11))
        .bg_linear_gradient(
            180.0,
            vec![
                (0.0, Color::from_hex("#17171B")),
                (1.0, Color::from_hex("#111114")),
            ],
        )
        .padding_trbl(26.0, 32.0, 24.0, 32.0)
        .justify(Justify::SpaceBetween)
        .clip(true)
        .child(body)
}

fn status_pill(label: &str, fg: &str, bg: Color, border: Color) -> UiNode {
    ui::pill(label)
        .size(15.0)
        .bold()
        .tracking_em(0.08)
        .padding_xy(14.0, 6.0)
        .color(Color::from_hex(fg))
        .bg(bg)
        .border(1.0, border)
}

fn spec_row(k: &str, v: &str) -> UiNode {
    ui::row()
        .full_width()
        .justify(Justify::SpaceBetween)
        .align(Align::Center)
        .child(
            ui::text(k)
                .size(19.0)
                .medium()
                .color(Color::from_hex("#A1A1AA")),
        )
        .child(
            ui::mono(v)
                .size(18.0)
                .semibold()
                .color(Color::from_hex("#F4F4F5")),
        )
}

fn cta_button(label: &str, white: bool) -> UiNode {
    let (bg, fg, border_c) = if white {
        ("#F4F4F5", "#09090B", Color::TRANSPARENT)
    } else {
        ("#202026", "#F4F4F5", Color::rgba(255, 255, 255, 0.16))
    };
    ui::row()
        .full_width()
        .height(54.0)
        .radius(999.0)
        .bg(Color::from_hex(bg))
        .border(1.0, border_c)
        .justify(Justify::Center)
        .align(Align::Center)
        .child(
            ui::text(label)
                .size(20.0)
                .bold()
                .color(Color::from_hex(fg)),
        )
}

fn card1_face(passed: bool) -> UiNode {
    let header = ui::row()
        .full_width()
        .justify(Justify::SpaceBetween)
        .align(Align::Center)
        .child(
            ui::row()
                .gap(10.0)
                .align(Align::Center)
                .child(ui::dot(
                    11.0,
                    Color::from_hex(if passed { "#22C55E" } else { "#F59E0B" }),
                ))
                .child(
                    ui::mono("MAIN · #418")
                        .size(18.0)
                        .bold()
                        .tracking_em(0.10)
                        .color(Color::from_hex("#D4D4D8")),
                ),
        )
        .child(if passed {
            ui::row()
                .gap(10.0)
                .align(Align::Center)
                .child(ui::svg(dot_matrix_check_svg(), 26.0, 26.0))
                .child(status_pill(
                    "PASS",
                    "#4ADE80",
                    Color::rgba(34, 197, 94, 0.16),
                    Color::rgba(34, 197, 94, 0.42),
                ))
        } else {
            status_pill(
                "CI RUNNING",
                "#FBBF24",
                Color::rgba(245, 158, 11, 0.15),
                Color::rgba(245, 158, 11, 0.36),
            )
        });

    let hero = ui::row()
        .full_width()
        .justify(Justify::SpaceBetween)
        .align(Align::End)
        .child(
            ui::mono(if passed { "06 / 06" } else { "04 / 06" })
                .size(76.0)
                .bold()
                .tracking_em(-0.045)
                .color(Color::from_hex("#FAFAFA")),
        )
        .child(
            ui::col()
                .align(Align::End)
                .gap(10.0)
                .child(
                    ui::text(if passed { "Merged" } else { "Building" })
                        .size(24.0)
                        .semibold()
                        .color(Color::from_hex(if passed { "#4ADE80" } else { "#D4D4D8" })),
                )
                .child(ui::svg(
                    dot_strip_svg(
                        6,
                        if passed { 6 } else { 4 },
                        if passed { "#22C55E" } else { "#F59E0B" },
                        "#3F3F46",
                    ),
                    97.0,
                    12.0,
                )),
        );

    let specs = ui::col()
        .full_width()
        .gap(8.0)
        .child(ui::divider(1.0, Color::rgba(255, 255, 255, 0.09)))
        .child(if passed {
            spec_row("Build time", "142 ms")
        } else {
            spec_row("Branch", "feat/dither-wave")
        })
        .child(if passed {
            spec_row("Deploy", "Queued")
        } else {
            spec_row("Checks", "4 of 6 running")
        });

    dark_card_shell(
        ui::col()
            .full_size()
            .justify(Justify::SpaceBetween)
            .child(header)
            .child(hero)
            .child(specs)
            .child(cta_button(if passed { "View commit" } else { "Merge PR" }, !passed)),
    )
}

fn card2_face(done: bool) -> UiNode {
    let header = ui::row()
        .full_width()
        .justify(Justify::SpaceBetween)
        .align(Align::Center)
        .child(
            ui::row()
                .gap(10.0)
                .align(Align::Center)
                .child(ui::dot(
                    11.0,
                    Color::from_hex(if done { "#38BDF8" } else { "#D4D4D8" }),
                ))
                .child(
                    ui::mono("SCENE.RS")
                        .size(18.0)
                        .bold()
                        .tracking_em(0.10)
                        .color(Color::from_hex("#D4D4D8")),
                ),
        )
        .child(if done {
            status_pill(
                "4K HDR",
                "#38BDF8",
                Color::rgba(56, 189, 248, 0.16),
                Color::rgba(56, 189, 248, 0.42),
            )
        } else {
            ui::mono("VideoToolbox H.264")
                .size(16.0)
                .semibold()
                .color(Color::from_hex("#A1A1AA"))
        });

    let hero = ui::row()
        .full_width()
        .justify(Justify::SpaceBetween)
        .align(Align::End)
        .child(
            ui::mono(if done { "4K60" } else { "42%" })
                .size(76.0)
                .bold()
                .tracking_em(-0.045)
                .color(Color::from_hex("#FAFAFA")),
        )
        .child(
            ui::col()
                .align(Align::End)
                .gap(10.0)
                .child(
                    ui::text(if done { "Exported" } else { "Rendering" })
                        .size(24.0)
                        .semibold()
                        .color(Color::from_hex(if done { "#38BDF8" } else { "#D4D4D8" })),
                )
                .child(ui::svg(
                    dot_strip_svg(
                        8,
                        if done { 8 } else { 4 },
                        if done { "#38BDF8" } else { "#FAFAFA" },
                        "#3F3F46",
                    ),
                    131.0,
                    12.0,
                )),
        );

    let specs = ui::col()
        .full_width()
        .gap(8.0)
        .child(ui::divider(1.0, Color::rgba(255, 255, 255, 0.09)))
        .child(if done {
            spec_row("Render time", "1.8 s")
        } else {
            spec_row("Resolution", "3840 x 2160")
        })
        .child(if done {
            spec_row("Size", "9.4 MB · H.264")
        } else {
            spec_row("Pipeline", "Metal HDR")
        });

    dark_card_shell(
        ui::col()
            .full_size()
            .justify(Justify::SpaceBetween)
            .child(header)
            .child(hero)
            .child(specs)
            .child(cta_button(if done { "Open MP4" } else { "Export 4K60" }, !done)),
    )
}

fn card3_face(live: bool) -> UiNode {
    let left = ui::col()
        .flex_grow(1.0)
        .full_height()
        .justify(Justify::SpaceBetween)
        .child(
            ui::row()
                .gap(10.0)
                .align(Align::Center)
                .child(ui::dot(
                    11.0,
                    Color::from_hex(if live { "#22C55E" } else { "#F59E0B" }),
                ))
                .child(
                    ui::mono(if live {
                        "LIVE · EDGE"
                    } else {
                        "BEBOU.APP · STAGED"
                    })
                    .size(18.0)
                    .bold()
                    .tracking_em(0.10)
                    .color(Color::from_hex(if live { "#4ADE80" } else { "#D4D4D8" })),
                ),
        )
        .child(
            ui::col()
                .gap(10.0)
                .child(
                    ui::display(if live {
                        "Shipped to prod"
                    } else {
                        "Ready to ship"
                    })
                    .size(62.0)
                    .bold()
                    .tracking_em(-0.04)
                    .color(Color::from_hex("#FAFAFA")),
                )
                .child(
                    ui::text(if live {
                        "Global edge live · Rollback ready"
                    } else {
                        "3 edge regions · 0 warnings"
                    })
                    .size(24.0)
                    .medium()
                    .color(Color::from_hex("#D4D4D8")),
                ),
        )
        .child(if live {
            ui::col()
                .gap(10.0)
                .child(
                    ui::row()
                        .full_width()
                        .justify(Justify::SpaceBetween)
                        .child(
                            ui::mono("EDGE TELEMETRY · 3 REGIONS NOMINAL")
                                .size(16.0)
                                .bold()
                                .color(Color::from_hex("#4ADE80")),
                        )
                        .child(
                            ui::mono("99.99%")
                                .size(16.0)
                                .bold()
                                .color(Color::from_hex("#4ADE80")),
                        ),
                )
                .child(ui::svg(barcode_svg(), 620.0, 40.0))
        } else {
            ui::col()
                .gap(10.0)
                .child(
                    ui::row()
                        .full_width()
                        .justify(Justify::SpaceBetween)
                        .child(
                            ui::mono("SFO · FRA · NRT")
                                .size(16.0)
                                .semibold()
                                .color(Color::from_hex("#A1A1AA")),
                        )
                        .child(
                            ui::mono("STAGE 3 / 4")
                                .size(16.0)
                                .semibold()
                                .color(Color::from_hex("#A1A1AA")),
                        ),
                )
                .child(
                    ui::row()
                        .full_width()
                        .gap(10.0)
                        .child(ui::box_().flex_grow(1.0).height(12.0).radius(999.0).bg("#F4F4F5"))
                        .child(ui::box_().flex_grow(1.0).height(12.0).radius(999.0).bg("#F4F4F5"))
                        .child(ui::box_().flex_grow(1.0).height(12.0).radius(999.0).bg("#F4F4F5"))
                        .child(
                            ui::box_()
                                .flex_grow(1.0)
                                .height(12.0)
                                .radius(999.0)
                                .bg(Color::rgba(255, 255, 255, 0.14)),
                        ),
                )
        });

    let right = ui::col()
        .width(416.0)
        .full_height()
        .justify(Justify::SpaceBetween)
        .align(Align::End)
        .child(if live {
            status_pill(
                "200 OK",
                "#4ADE80",
                Color::rgba(34, 197, 94, 0.16),
                Color::rgba(34, 197, 94, 0.42),
            )
        } else {
            status_pill(
                "RELEASE CANDIDATE",
                "#E4E4E7",
                Color::rgba(255, 255, 255, 0.07),
                Color::rgba(255, 255, 255, 0.16),
            )
        })
        .child(
            ui::mono(if live { "12 ms" } else { "v2.0.4" })
                .size(86.0)
                .bold()
                .tracking_em(-0.05)
                .color(Color::from_hex("#FAFAFA")),
        )
        .child(cta_button(
            if live { "Open site" } else { "Deploy to prod" },
            !live,
        ));

    dark_card_shell(
        ui::row()
            .full_size()
            .gap(40.0)
            .align(Align::Stretch)
            .child(left)
            .child(ui::box_().width(1.0).full_height().bg(Color::rgba(255, 255, 255, 0.10)))
            .child(right),
    )
}

fn recoil(beat: &BeatGrid, card: &DitherWaveCard, rot_sign: f64) -> Action {
    action_all(vec![
        action_chain(vec![
            card.z.to(-12.0, beat.dur(0.24).s().ease(Ease::OutQuad)),
            card.z.to(6.0, beat.dur(0.56).s().in_out_cubic()),
            card.z.to(0.0, beat.dur(0.65).s().out_cubic()),
        ]),
        action_chain(vec![
            card.rot_x
                .to(2.0 * rot_sign, beat.dur(0.32).s().ease(Ease::OutQuad)),
            card.rot_x.to(0.0, beat.dur(1.13).s().in_out_cubic()),
        ]),
    ])
}

pub fn scene(s: &mut Stage) {
    let beat = s.beats(128.0);
    s.background.set_initial(Color::from_hex("#09090B"));
    s.look = Some(
        SpatialGlassLook::new()
            .bloom(0.16, 0.94, 0.55)
            .edge_chromatic(0.0)
            .rim_specular(0.0)
            .into(),
    );

    s.camera.position.set_initial(Vec3::new(-14.0, 0.0, 1222.0));
    s.camera.target.set_initial(Vec3::ZERO);

    // Subtle analytical LightRibbon3D backdrop layers exercising Silk, Flare, and Aurora modes.
    let ribbon_silk = LightRibbon3D::mode(LightRibbonMode::Silk)
        .id("ribbon-silk")
        .size(2600.0, 1500.0)
        .pos(0.0, 0.0, -320.0)
        .opacity(0.28)
        .primary_color("#1D4ED8")
        .secondary_color("#09090B")
        .accent_color("#38BDF8")
        .speed(0.38)
        .render_order(-20);

    let ribbon_aurora = LightRibbon3D::mode(LightRibbonMode::Aurora)
        .id("ribbon-aurora")
        .size(2400.0, 1300.0)
        .pos(-280.0, 160.0, -280.0)
        .opacity(0.16)
        .primary_color("#7C3AED")
        .secondary_color("#09090B")
        .accent_color("#EC4899")
        .speed(0.32)
        .render_order(-19);

    let ribbon_flare = LightRibbon3D::mode(LightRibbonMode::Flare)
        .id("ribbon-flare")
        .size(2200.0, 900.0)
        .pos(0.0, 320.0, -240.0)
        .opacity(0.14)
        .primary_color("#38BDF8")
        .secondary_color("#09090B")
        .accent_color("#FFD23F")
        .intensity_val(0.75)
        .render_order(-18);

    // Three staggered DitherWaveCards exercising Iridescent, Bebou, Cobalt, and Nothing palettes.
    let card1 = DitherWaveCard::from_ui(card1_face(false), card1_face(true))
        .id("card-ci")
        .size(711.0, 390.0)
        .pos(-364.5, 215.0, 0.0)
        .corner_radius(24.0)
        .origin(DitherWaveOrigin::Bottom)
        .palette(DitherWavePalette::Iridescent)
        .wave_width(0.40)
        .dot_size(4.5)
        .chromatic(1.15)
        .rim_shimmer(1.1)
        .cast_shadow(false);

    let card2 = DitherWaveCard::from_ui(card2_face(false), card2_face(true))
        .id("card-render")
        .size(711.0, 390.0)
        .pos(364.5, 215.0, 0.0)
        .corner_radius(24.0)
        .origin(DitherWaveOrigin::Right)
        .palette(DitherWavePalette::Cobalt)
        .wave_width(0.40)
        .dot_size(4.5)
        .chromatic(1.15)
        .rim_shimmer(1.1)
        .cast_shadow(false);

    let card3 = DitherWaveCard::from_ui(card3_face(false), card3_face(true))
        .id("card-prod")
        .size(1440.0, 412.0)
        .pos(0.0, -204.0, 0.0)
        .corner_radius(24.0)
        .origin(DitherWaveOrigin::Center)
        .palette(DitherWavePalette::Bebou)
        .wave_width(0.40)
        .dot_size(4.5)
        .chromatic(1.15)
        .rim_shimmer(1.1)
        .cast_shadow(false);

    // Subtle footer badge card exercising the Nothing red palette.
    let badge_card = DitherWaveCard::from_ui(
        ui::row()
            .full_size()
            .radius(999.0)
            .bg(Color::from_hex("#141417"))
            .border(1.0, Color::rgba(255, 255, 255, 0.14))
            .justify(Justify::Center)
            .align(Align::Center)
            .child(
                ui::mono("PALETTES · IRIDESCENT · COBALT · BEBOU · NOTHING")
                    .size(14.0)
                    .bold()
                    .tracking_em(0.14)
                    .color(Color::from_hex("#E4E4E7")),
            ),
        ui::row()
            .full_size()
            .radius(999.0)
            .bg(Color::from_hex("#18181B"))
            .border(1.0, Color::from_hex("#EF4444"))
            .justify(Justify::Center)
            .align(Align::Center)
            .child(
                ui::mono("NATIVE METAL · 120 HZ DITHER WAVE SHADER")
                    .size(14.0)
                    .bold()
                    .tracking_em(0.14)
                    .color(Color::from_hex("#FCA5A5")),
            ),
    )
    .id("card-palette-badge")
    .size(560.0, 40.0)
    .pos(0.0, -456.0, 0.0)
    .corner_radius(20.0)
    .origin(DitherWaveOrigin::Left)
    .palette(DitherWavePalette::Nothing)
    .wave_width(0.42)
    .dot_size(3.5)
    .cast_shadow(false);

    s.add(ribbon_silk);
    s.add(ribbon_aurora);
    s.add(ribbon_flare);
    s.add(card1.clone());
    s.add(card2.clone());
    s.add(card3.clone());
    s.add(badge_card.clone());

    let wave_tw = beat.dur(1.45).s().in_out_cubic();
    let cam = s.camera.clone();
    s.act(|a| {
        // Wave 1 Launch (A -> B)
        a.run(beat.on_all(
            0.0,
            vec![card1.wave(0.0, 1.0, wave_tw), recoil(&beat, &card1, 1.0)],
        ));
        a.run(beat.on_all(
            0.3,
            vec![card2.wave(0.0, 1.0, wave_tw), recoil(&beat, &card2, 1.0)],
        ));
        a.run(beat.on_all(
            0.6,
            vec![card3.wave(0.0, 1.0, wave_tw), recoil(&beat, &card3, 1.0)],
        ));
        a.run(beat.on(0.9, badge_card.wave(0.0, 1.0, wave_tw)));

        // Continuous C1-smooth camera breathing (exact 0-px wrap at beat 12)
        a.run(beat.on(
            0.0,
            action_chain(vec![
                cam.fly_to(
                    CameraPose::new().pos(16.0, 0.0, 1196.0),
                    beat.dur(6.0).s().in_out_sine(),
                ),
                cam.fly_to(
                    CameraPose::new().pos(-14.0, 0.0, 1222.0),
                    beat.dur(6.0).s().in_out_sine(),
                ),
            ]),
        ));

        // Reverse Wave (B -> A, ping-pong stagger)
        a.run(beat.on_all(
            6.5,
            vec![card3.wave(1.0, 2.0, wave_tw), recoil(&beat, &card3, -1.0)],
        ));
        a.run(beat.on_all(
            6.8,
            vec![card2.wave(1.0, 2.0, wave_tw), recoil(&beat, &card2, -1.0)],
        ));
        a.run(beat.on_all(
            7.1,
            vec![card1.wave(1.0, 2.0, wave_tw), recoil(&beat, &card1, -1.0)],
        ));
        a.run(beat.on(7.4, badge_card.wave(1.0, 2.0, wave_tw)));
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("showcase-dither-waves", scene)
}
