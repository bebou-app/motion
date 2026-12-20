//! Faithful port of `examples/showcase-glass-materials.ts` (19.355s, 40 beats @ 124 BPM).
//!
//! Exercises ALL 10 curated raymarched 3D glass & metal `LiquidGlass3D` materials
//! (`Clear` through `Aluminium`) over a cream `#FAF9F6` `GRID 24` drafting sheet with
//! vermilion `#E55228` and charcoal `#1A1A19` optical calibration bands via `UiCard`,
//! plus a 180-degree half-turn `flip_to` obsidian plaque and continuous drift.

use bebou_motion::prelude::*;

#[derive(Copy, Clone)]
struct SpecimenDef {
    material: LiquidGlassMaterial,
    title: &'static str,
    index_label: &'static str,
}

const OPTICAL_SET: [SpecimenDef; 4] = [
    SpecimenDef {
        material: LiquidGlassMaterial::Clear,
        title: "Clear",
        index_label: "01",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Frosted,
        title: "Frosted",
        index_label: "02",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Liquid,
        title: "Liquid",
        index_label: "03",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Satin,
        title: "Satin",
        index_label: "04",
    },
];

const TINTED_SET: [SpecimenDef; 4] = [
    SpecimenDef {
        material: LiquidGlassMaterial::Smoked,
        title: "Smoked",
        index_label: "05",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Amber,
        title: "Amber",
        index_label: "06",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Pearl,
        title: "Pearl",
        index_label: "07",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Obsidian,
        title: "Obsidian",
        index_label: "08",
    },
];

const METAL_SET: [SpecimenDef; 2] = [
    SpecimenDef {
        material: LiquidGlassMaterial::Chrome,
        title: "Chrome",
        index_label: "09",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Aluminium,
        title: "Aluminium",
        index_label: "10",
    },
];

const FAN_SET: [SpecimenDef; 5] = [
    SpecimenDef {
        material: LiquidGlassMaterial::Amber,
        title: "Amber",
        index_label: "06",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Pearl,
        title: "Pearl",
        index_label: "07",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Liquid,
        title: "Liquid",
        index_label: "03",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Chrome,
        title: "Chrome",
        index_label: "09",
    },
    SpecimenDef {
        material: LiquidGlassMaterial::Aluminium,
        title: "Aluminium",
        index_label: "10",
    },
];

fn build_grid_backdrop_ui() -> UiNode {
    // Architectural GRID 24 cream sheet with twin #E55228 vermilion & #1A1A19 calibration bands.
    let mut grid_lines = String::with_capacity(4096);
    grid_lines.push_str(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">"#,
    );
    grid_lines.push_str(r##"<rect width="1920" height="1080" fill="#FAF9F6"/>"##);
    for x in (0..=1920).step_by(24) {
        grid_lines.push_str(&format!(
            r#"<line x1="{x}" y1="0" x2="{x}" y2="1080" stroke="rgba(26,26,25,0.068)" stroke-width="1"/>"#
        ));
    }
    for y in (0..=1080).step_by(24) {
        grid_lines.push_str(&format!(
            r#"<line x1="0" y1="{y}" x2="1920" y2="{y}" stroke="rgba(26,26,25,0.068)" stroke-width="1"/>"#
        ));
    }
    grid_lines.push_str("</svg>");

    ui::stack()
        .full_size()
        .bg(Color::from_hex("#FAF9F6"))
        .child(ui::svg(grid_lines, 1920.0, 1080.0))
        .child(
            ui::col()
                .full_size()
                .justify(Justify::Center)
                .child(ui::box_().full_width().height(76.0).bg(Color::from_hex("#E55228")))
                .child(ui::box_().full_width().height(76.0).bg(Color::from_hex("#1A1A19"))),
        )
}

fn build_header_ui(idx: &str, title: &str, badge: &str) -> UiNode {
    ui::row()
        .full_size()
        .padding_xy(56.0, 0.0)
        .justify(Justify::SpaceBetween)
        .align(Align::Center)
        .child(
            ui::row()
                .gap(20.0)
                .align(Align::Baseline)
                .child(
                    ui::mono(idx)
                        .size(18.0)
                        .semibold()
                        .tracking_em(0.08)
                        .color(Color::rgba(26, 26, 25, 0.56)),
                )
                .child(
                    ui::display(title)
                        .size(42.0)
                        .bold()
                        .tracking_em(-0.03)
                        .color(Color::from_hex("#1A1A19")),
                ),
        )
        .child(
            ui::pill(badge)
                .bg(Color::rgba(250, 249, 246, 0.85))
                .border(2.0, Color::from_hex("#E55228"))
                .padding_xy(20.0, 8.0)
                .size(16.0)
                .bold()
                .tracking_em(0.14)
                .color(Color::from_hex("#E55228")),
        )
}

fn make_specimen(
    id: impl Into<String>,
    spec: SpecimenDef,
    width: f64,
    height: f64,
    depth: f64,
    bevel: f64,
    corner_radius: f64,
    x: f64,
    y: f64,
    z: f64,
    rot_x: f64,
    rot_y: f64,
    pathtrace: bool,
    visible: bool,
) -> LiquidGlass3D {
    let mut slab = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: spec.material,
        layout: Some(LiquidGlassLayout::Specimen),
        optics_mode: if pathtrace {
            Some(OpticsMode::Pathtrace)
        } else {
            None
        },
        path_samples: if pathtrace { Some(6) } else { None },
        ray_bounces: if pathtrace { Some(3) } else { None },
        title: Some(spec.title.into()),
        index_label: Some(spec.index_label.into()),
        width,
        height,
        depth,
        bevel,
        corner_radius,
        ..Default::default()
    })
    .id(id)
    .pos(x, y, z)
    .rot(rot_x, rot_y, 0.0);

    if !visible {
        slab = slab.hidden();
    }
    slab
}

pub fn scene(s: &mut Stage) {
    let beat = s.beats(124.0); // 0.48387s/beat, 40 beats = 19.355s
    s.background.set_initial(Color::from_hex("#FAF9F6"));
    s.look = Some(
        SpatialGlassLook::new()
            .bloom(0.14, 1.55, 0.6)
            .edge_chromatic(0.0)
            .rim_specular(0.0)
            .into(),
    );

    // 1. Cream GRID 24 drafting sheet + twin optical calibration bands via UiCard
    let backdrop = UiCard::new(build_grid_backdrop_ui())
        .id("specimen-backdrop")
        .size(1920.0, 1080.0)
        .uniform_scale(1.75)
        .z(-160.0)
        .dpr(2.0)
        .cast_shadow(false)
        .render_order(-10);

    // 2. Dynamic act header & static footer
    let header_beat = beat;
    let header = UiCard::dynamic(move |t| {
        let (idx, title, badge) = if t >= header_beat.at(28.0) {
            ("10/10", "8 Glass · 2 Metal · 120 Hz", "METAL")
        } else if t >= header_beat.at(20.0) {
            ("09–10/10", "Raymarched Metal", "METAL")
        } else if t >= header_beat.at(12.0) {
            ("05–08/10", "Tinted & Pearl", "GLASS")
        } else if t >= header_beat.at(4.0) {
            ("01–04/10", "Optical Glass", "GLASS")
        } else {
            ("01/10", "CSS stops at blur.", "GLASS")
        };
        build_header_ui(idx, title, badge)
    })
    .id("act-header")
    .size(1320.0, 88.0)
    .pos(0.0, 296.0, -40.0)
    .dpr(2.0)
    .cast_shadow(false)
    .render_order(20);

    let footer = UiCard::new(
        ui::row()
            .full_size()
            .justify(Justify::Center)
            .align(Align::Center)
            .child(
                ui::mono("GRID 24 · #E55228 · #1A1A19 · WGPU METAL RAYMARCHED 3D")
                    .size(16.0)
                    .semibold()
                    .tracking_em(0.18)
                    .color(Color::rgba(26, 26, 25, 0.44)),
            ),
    )
    .id("spec-footer")
    .size(1200.0, 44.0)
    .pos(0.0, -338.0, -40.0)
    .dpr(2.0)
    .cast_shadow(false)
    .render_order(20);

    let rig = Group3D::group().id("specimen-rig");

    // Act 1 hero slab: 01 Clear
    let hero_clear = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::Clear,
        layout: Some(LiquidGlassLayout::Specimen),
        optics_mode: Some(OpticsMode::Pathtrace),
        path_samples: Some(6),
        ray_bounces: Some(3),
        title: Some("Clear".into()),
        index_label: Some("01".into()),
        width: 355.0,
        height: 445.0,
        depth: 88.0,
        bevel: 24.0,
        corner_radius: 42.0,
        ior: Some(1.54),
        dispersion: Some(0.24),
        refraction_strength: Some(0.9),
        ..Default::default()
    })
    .id("hero-clear")
    .pos(0.0, -22.0, 24.0)
    .rot(4.0, -10.0, 0.0);

    // Act 2: 01–04 Optical Glass
    let rail_x = [-465.0, -155.0, 155.0, 465.0];
    let optical_slabs: Vec<LiquidGlass3D> = OPTICAL_SET
        .iter()
        .enumerate()
        .map(|(i, &spec)| {
            make_specimen(
                format!("opt-{}", spec.index_label),
                spec,
                270.0,
                390.0,
                74.0,
                20.0,
                36.0,
                rail_x[i],
                -18.0,
                70.0,
                5.0,
                -22.0 + i as f64 * 5.0,
                true,
                false,
            )
        })
        .collect();

    // Act 3: 05–08 Tinted & Pearl
    let tinted_slabs: Vec<LiquidGlass3D> = TINTED_SET
        .iter()
        .enumerate()
        .map(|(i, &spec)| {
            make_specimen(
                format!("tint-{}", spec.index_label),
                spec,
                270.0,
                390.0,
                78.0,
                20.0,
                36.0,
                rail_x[i],
                -18.0,
                70.0,
                5.0,
                22.0 - i as f64 * 5.0,
                true,
                false,
            )
        })
        .collect();

    // Act 4: 09 Chrome & 10 Aluminium
    let metal_x = [-240.0, 240.0];
    let metal_slabs: Vec<LiquidGlass3D> = METAL_SET
        .iter()
        .enumerate()
        .map(|(i, &spec)| {
            make_specimen(
                format!("metal-{}", spec.index_label),
                spec,
                340.0,
                430.0,
                86.0,
                24.0,
                40.0,
                metal_x[i],
                -10.0,
                85.0,
                if i == 0 { 10.0 } else { -14.0 },
                if i == 0 { -30.0 } else { 20.0 },
                false,
                false,
            )
        })
        .collect();

    // Act 5: 5-slab hero fan + 180-degree half-turn obsidian finale
    let fan_x = [-530.0, -265.0, 0.0, 265.0, 530.0];
    let fan_z = [54.0, 68.0, 84.0, 68.0, 54.0];
    let fan_slabs: Vec<LiquidGlass3D> = FAN_SET
        .iter()
        .enumerate()
        .map(|(i, &spec)| {
            make_specimen(
                format!("fan-{}", spec.index_label),
                spec,
                238.0,
                356.0,
                68.0,
                18.0,
                32.0,
                fan_x[i],
                -20.0,
                fan_z[i],
                4.0,
                -20.0 + i as f64 * 4.0,
                true,
                false,
            )
        })
        .collect();
    let center_slab = fan_slabs[2].clone();

    rig.add(&hero_clear.clone().into_node());
    for slab in optical_slabs
        .iter()
        .chain(tinted_slabs.iter())
        .chain(metal_slabs.iter())
        .chain(fan_slabs.iter())
    {
        rig.add(&slab.clone().into_node());
    }

    s.add(backdrop);
    s.add(header.clone());
    s.add(footer.clone());
    s.add(rig);

    let cam = s.camera.clone();
    s.act(|a| {
        // ACT 1 (0–4): 01 Clear lifts off the page & bends the optical bands
        a.run(beat.on_all(
            0.0,
            vec![
                cam.fly_to(
                    CameraPose::new()
                        .pos(0.0, 0.0, 985.0)
                        .look_at(Vec3::new(0.0, -14.0, 70.0)),
                    beat.dur(4.0).s().ease(Ease::OutSine),
                ),
                hero_clear.z.from_to(24.0, 125.0, beat.dur(1.6).s().snappy()),
                action_chain(vec![
                    hero_clear
                        .rot_y
                        .from_to(-10.0, -28.0, beat.dur(1.4).s().out_cubic()),
                    hero_clear.rot_y.to(26.0, beat.dur(2.7).s().linear()),
                ]),
                hero_clear.rot_x.from_to(4.0, 12.0, beat.dur(4.0).s().linear()),
            ],
        ));

        // ACT 2A (4–8): 01–04 Optical Glass Wide Rail
        let mut opt_enter = vec![
            hero_clear.hide(),
            cam.fly_to(
                CameraPose::new()
                    .pos(-55.0, 0.0, 1130.0)
                    .look_at(Vec3::new(0.0, -14.0, 70.0)),
                Tween::instant(),
            ),
        ];
        for (i, slab) in optical_slabs.iter().enumerate() {
            opt_enter.push(slab.show());
            opt_enter.push(slab.z.from_to(
                -20.0,
                70.0,
                beat.dur(1.1).s().snappy().delay(beat.dur(i as f64 * 0.2)),
            ));
            opt_enter.push(slab.rot_y.from_to(
                -24.0,
                24.0,
                beat.dur(3.6)
                    .s()
                    .in_out_cubic()
                    .delay(beat.dur(i as f64 * 0.15)),
            ));
        }
        a.run(beat.on_all(4.0, opt_enter));
        a.run(beat.on(
            4.05,
            cam.fly_to(
                CameraPose::new()
                    .pos(55.0, 0.0, 1030.0)
                    .look_at(Vec3::new(0.0, -14.0, 70.0)),
                beat.dur(3.85).s().in_out_cubic(),
            ),
        ));

        // ACT 2B (8–12): Macro close-up on 02 Frosted & 03 Liquid
        a.run(beat.on_all(
            8.0,
            vec![
                header.fade_out(0.08.s()),
                footer.fade_out(0.08.s()),
                cam.fly_to(
                    CameraPose::new()
                        .pos(10.0, -18.0, 710.0)
                        .look_at(Vec3::new(4.0, -18.0, 70.0)),
                    beat.dur(1.5).s().out_cubic(),
                ),
                optical_slabs[1]
                    .rot_y
                    .from_to(20.0, -24.0, beat.dur(3.9).s().in_out_cubic()),
                optical_slabs[2]
                    .rot_y
                    .from_to(-30.0, 32.0, beat.dur(3.9).s().in_out_cubic()),
                optical_slabs[2]
                    .rot_x
                    .from_to(10.0, -8.0, beat.dur(3.9).s().in_out_cubic()),
            ],
        ));

        // ACT 3A (12–16): 05–08 Tinted & Pearl Wide Rail
        let mut tint_enter: Vec<Action> = optical_slabs.iter().map(|slab| slab.hide()).collect();
        tint_enter.push(cam.fly_to(
            CameraPose::new()
                .pos(55.0, 0.0, 1120.0)
                .look_at(Vec3::new(0.0, -14.0, 70.0)),
            Tween::instant(),
        ));
        for (i, slab) in tinted_slabs.iter().enumerate() {
            tint_enter.push(slab.show());
            tint_enter.push(slab.z.from_to(
                -20.0,
                70.0,
                beat.dur(1.1).s().snappy().delay(beat.dur(i as f64 * 0.2)),
            ));
            tint_enter.push(slab.rot_y.from_to(
                24.0,
                -24.0,
                beat.dur(3.6)
                    .s()
                    .in_out_cubic()
                    .delay(beat.dur(i as f64 * 0.15)),
            ));
        }
        a.run(beat.on_all(12.0, tint_enter));
        a.run(beat.on_all(
            12.04,
            vec![
                header.show(),
                footer.show(),
                cam.fly_to(
                    CameraPose::new()
                        .pos(-55.0, 0.0, 1020.0)
                        .look_at(Vec3::new(0.0, -14.0, 70.0)),
                    beat.dur(3.86).s().in_out_cubic(),
                ),
            ],
        ));

        // ACT 3B (16–20): Macro close-up on 07 Pearl & 08 Obsidian
        a.run(beat.on_all(
            16.0,
            vec![
                header.fade_out(0.08.s()),
                footer.fade_out(0.08.s()),
                cam.fly_to(
                    CameraPose::new()
                        .pos(305.0, -24.0, 715.0)
                        .look_at(Vec3::new(310.0, -18.0, 70.0)),
                    beat.dur(1.5).s().out_cubic(),
                ),
                tinted_slabs[2]
                    .rot_y
                    .from_to(-28.0, 28.0, beat.dur(3.9).s().in_out_cubic()),
                tinted_slabs[2]
                    .rot_x
                    .from_to(12.0, -10.0, beat.dur(3.9).s().in_out_cubic()),
                tinted_slabs[3]
                    .rot_y
                    .from_to(26.0, -28.0, beat.dur(3.9).s().in_out_cubic()),
                tinted_slabs[3]
                    .rot_x
                    .from_to(-8.0, 12.0, beat.dur(3.9).s().in_out_cubic()),
            ],
        ));

        // ACT 4A (20–24): 09 Chrome & 10 Aluminium Monumental Pair
        let mut metal_enter: Vec<Action> = tinted_slabs.iter().map(|slab| slab.hide()).collect();
        metal_enter.push(cam.fly_to(
            CameraPose::new()
                .pos(-60.0, 0.0, 1090.0)
                .look_at(Vec3::new(0.0, -10.0, 85.0)),
            Tween::instant(),
        ));
        for (i, slab) in metal_slabs.iter().enumerate() {
            metal_enter.push(slab.show());
            metal_enter.push(slab.z.from_to(
                -30.0,
                85.0,
                beat.dur(1.2).s().snappy().delay(beat.dur(i as f64 * 0.25)),
            ));
        }
        metal_enter.push(
            metal_slabs[0]
                .rot_y
                .from_to(-32.0, 30.0, beat.dur(3.9).s().in_out_cubic()),
        );
        metal_enter.push(
            metal_slabs[0]
                .rot_x
                .from_to(14.0, -14.0, beat.dur(3.9).s().in_out_cubic()),
        );
        metal_enter.push(
            metal_slabs[1]
                .rot_y
                .from_to(22.0, -18.0, beat.dur(3.9).s().in_out_cubic()),
        );
        metal_enter.push(
            metal_slabs[1]
                .rot_x
                .from_to(-12.0, 12.0, beat.dur(3.9).s().in_out_cubic()),
        );
        a.run(beat.on_all(20.0, metal_enter));
        a.run(beat.on_all(
            20.04,
            vec![
                header.show(),
                footer.show(),
                cam.fly_to(
                    CameraPose::new()
                        .pos(25.0, 0.0, 1040.0)
                        .look_at(Vec3::new(0.0, -10.0, 85.0)),
                    beat.dur(3.86).s().in_out_cubic(),
                ),
            ],
        ));

        // ACT 4B (24–28): 10 Aluminium Brushed Grain Macro
        a.run(beat.on_all(
            24.0,
            vec![
                header.fade_out(0.08.s()),
                footer.fade_out(0.08.s()),
                cam.fly_to(
                    CameraPose::new()
                        .pos(220.0, -10.0, 760.0)
                        .look_at(Vec3::new(210.0, -10.0, 85.0)),
                    beat.dur(1.6).s().out_cubic(),
                ),
                metal_slabs[0]
                    .rot_y
                    .to(-22.0, beat.dur(3.9).s().in_out_cubic()),
                metal_slabs[1]
                    .rot_x
                    .from_to(-20.0, 20.0, beat.dur(3.9).s().in_out_cubic()),
                metal_slabs[1]
                    .rot_y
                    .from_to(18.0, -22.0, beat.dur(3.9).s().in_out_cubic()),
            ],
        ));

        // ACT 5A (28–32): 5-Slab Specimen Fan
        let mut fan_enter: Vec<Action> = metal_slabs.iter().map(|slab| slab.hide()).collect();
        fan_enter.push(cam.fly_to(
            CameraPose::new()
                .pos(-40.0, 0.0, 1185.0)
                .look_at(Vec3::new(0.0, -16.0, 68.0)),
            Tween::instant(),
        ));
        for (i, slab) in fan_slabs.iter().enumerate() {
            let center_dist = (i as f64 - 2.0).abs();
            fan_enter.push(slab.show());
            fan_enter.push(slab.z.from_to(
                -30.0,
                fan_z[i],
                beat.dur(1.0).s().snappy().delay(beat.dur(center_dist * 0.16)),
            ));
            fan_enter.push(slab.rot_y.from_to(
                -22.0,
                22.0,
                beat.dur(3.7)
                    .s()
                    .in_out_cubic()
                    .delay(beat.dur(i as f64 * 0.12)),
            ));
        }
        a.run(beat.on_all(28.0, fan_enter));
        a.run(beat.on_all(
            28.04,
            vec![
                header.show(),
                footer.show(),
                cam.fly_to(
                    CameraPose::new()
                        .pos(40.0, 0.0, 1105.0)
                        .look_at(Vec3::new(0.0, -16.0, 68.0)),
                    beat.dur(3.86).s().in_out_cubic(),
                ),
            ],
        ));

        // ACT 5B (32–40): 180-degree half-turn flip_to Obsidian Finale
        let mut finale = vec![
            header.fade_out(0.12.s()),
            footer.fade_out(0.12.s()),
            center_slab.flip_to(
                LiquidGlassFlipTarget {
                    material: Some(LiquidGlassMaterial::Obsidian),
                    layout: Some(LiquidGlassLayout::Card),
                    theme: Some(LiquidGlassTheme::Light),
                    width: Some(940.0),
                    height: Some(410.0),
                    depth: Some(64.0),
                    y: Some(8.0),
                    z: Some(95.0),
                    rot_y: Some(8.0),
                    rot_x: Some(3.0),
                    turns: Some(0.5),
                    kicker: Some("BEBOU MOTION V2 · METAL".into()),
                    title: Some("motion.bebou.app".into()),
                    subtitle: Some("10 raymarched 3D materials · 120 Hz live & 4K60 MP4".into()),
                    pills: Some(vec!["8 Glass".into(), "2 Metal".into(), "MIT".into()]),
                    accent: Some(Color::from_hex("#FFD23F")),
                    ..Default::default()
                },
                beat.dur(2.2).s().in_out_cubic(),
            ),
            cam.fly_to(
                CameraPose::new()
                    .pos(0.0, 0.0, 1015.0)
                    .look_at(Vec3::new(0.0, 8.0, 95.0)),
                beat.dur(2.2).s().in_out_cubic(),
            ),
        ];
        for idx in [0usize, 1, 3, 4] {
            let dir = if idx < 2 { -1.0 } else { 1.0 };
            finale.push(
                fan_slabs[idx]
                    .x
                    .to(dir * 1080.0, beat.dur(0.85).s().ease(Ease::InCubic)),
            );
            finale.push(
                fan_slabs[idx]
                    .opacity
                    .to(0.0, beat.dur(0.75).s().out_cubic()),
            );
            finale.push(
                fan_slabs[idx]
                    .visible
                    .to(false, Tween::instant().delay(beat.dur(0.85))),
            );
        }
        a.run(beat.on_all(32.0, finale));

        // Beats 34.2–40.0: continuous studio drift (zero frozen hold)
        a.run(beat.on_all(
            34.2,
            vec![
                center_slab.rot_y.to(173.0, beat.dur(5.8).s().linear()),
                center_slab.rot_x.to(-3.0, beat.dur(5.8).s().linear()),
                cam.fly_to(
                    CameraPose::new()
                        .pos(0.0, 0.0, 950.0)
                        .look_at(Vec3::new(0.0, 8.0, 95.0)),
                    beat.dur(5.8).s().linear(),
                ),
            ],
        ));
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("showcase-glass-materials", scene)
}
