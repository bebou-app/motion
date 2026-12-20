//! Faithful port of `examples/showcase-dont-blink.ts` (12.2s, 128 BPM).
//!
//! Exercises: `BeatGrid`, `KineticWord`, `kinetic_sequence`, `LetterPortal::dive`,
//! `SpecScrollWall`, `EdgeGlowFrame::ignite`, `LiquidGlass3D` raymarched slab + `flip_to()`,
//! and `SpatialGlassLook`.

use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    let beat = s.beats(128.0);
    s.background.set_initial(Color::from_hex("#09090B"));
    s.look = Some(
        SpatialGlassLook::new()
            .bloom_intensity(0.42)
            .edge_chromatic(0.08)
            .rim_specular(0.0)
            .into(),
    );

    let hero_title = KineticWord::new("BEBOU MOTION")
        .kicker("RUST + METAL")
        .gradient(vec![
            Color::from_hex("#FFD23F"),
            Color::from_hex("#F97316"),
            Color::from_hex("#EC4899"),
        ])
        .font_size(168.0)
        .pos(0.0, 155.0, -120.0)
        .bloom_boost(0.3);

    let refract_bg = KineticWord::new("120 HZ")
        .gradient(vec![
            Color::from_hex("#FFD23F"),
            Color::from_hex("#F97316"),
            Color::from_hex("#EC4899"),
            Color::from_hex("#38BDF8"),
        ])
        .font_size(310.0)
        .pos(0.0, 52.0, -160.0)
        .opacity(0.0)
        .bloom_boost(0.35);

    let glow = EdgeGlowFrame::new().thickness(56.0).opacity(1.0);

    let prism = LiquidGlass3D::new(LiquidGlass3DOptions {
        material: LiquidGlassMaterial::LiquidGlass,
        kicker: Some("BEBOU MOTION V2".into()),
        title: Some("Metal".into()),
        subtitle: Some("3D RAYMARCHED LIQUID GLASS".into()),
        accent: Color::from_hex("#F97316"),
        width: 540.0,
        height: 540.0,
        depth: 96.0,
        bevel: 26.0,
        ior: Some(1.54),
        dispersion: Some(0.52),
        frost: Some(0.32),
        ..Default::default()
    })
    .pos(0.0, -235.0, 40.0)
    .rot(26.0, -26.0, 0.0);

    let portal = LetterPortal::new("Motion")
        .focus_index(4)
        .theme(LetterPortalTheme::Light)
        .font_size(280.0);

    let specs = SpecScrollWall::new(vec![
        "4x4 wgpu Metal 3D camera",
        "Raymarched 3D Liquid Glass",
        "Live Snell chromatic refraction",
        "1-bit Dither & Edge-ASCII",
        "0 KB <video> footprint",
        "4K60 VideoToolbox MP4",
    ])
    .highlight_index(1)
    .font_size(66.0)
    .opacity(0.0);

    let flash_cues = vec![
        KineticCue::new("Don't blink.", 0.75)
            .theme(KineticTheme::Dark)
            .scale(0.96),
        KineticCue::new("3", 0.5).theme(KineticTheme::Light),
        KineticCue::new("2", 0.5).theme(KineticTheme::Dark),
        KineticCue::new("1", 0.5).theme(KineticTheme::Light),
        KineticCue::new("Zero Browser.", 0.9).theme(KineticTheme::Dark),
        KineticCue::new("Zero DOM.", 0.9).theme(KineticTheme::Light),
        KineticCue::new("Pure Metal.", 0.95)
            .theme(KineticTheme::Dark)
            .accent_icon(AccentIconKind::Bolt)
            .accent_color("#22C55E")
            .gradient(vec![
                Color::from_hex("#FFD23F"),
                Color::from_hex("#F97316"),
                Color::from_hex("#EC4899"),
            ])
            .bloom_boost(0.35),
    ];
    let flash = kinetic_sequence(
        s,
        &beat,
        &flash_cues,
        KineticSequenceOptions {
            start_beat: 2.5,
            punch_scale: 1.12,
            ..Default::default()
        },
    );

    let setup_cues = vec![
        KineticCue::new("All this in 60 lines:", 1.0)
            .theme(KineticTheme::Dark)
            .font_size(108.0),
    ];
    let setup = kinetic_sequence(
        s,
        &beat,
        &setup_cues,
        KineticSequenceOptions {
            start_beat: 9.45,
            punch_scale: 1.08,
            ..Default::default()
        },
    );

    s.add(hero_title.clone());
    s.add(refract_bg.clone());
    s.add(glow.clone());
    s.add(prism.clone());
    s.add(portal.clone());
    s.add(specs.clone());

    let prism_node: Node3D = prism.clone().into_node();
    let cam = s.camera.clone();
    let portal_dive = portal.dive(s, beat.dur(2.0), 0.16, "#09090B", 26.0);

    s.act(|a| {
        a.run(beat.on_all(
            0.0,
            vec![
                prism.y.from_to(-235.0, -75.0, beat.dur(2.2).s().out_cubic()),
                prism.rot_x.from_to(28.0, 6.0, beat.dur(2.2).s().out_cubic()),
                prism
                    .rot_y
                    .from_to(-26.0, 16.0, beat.dur(2.4).s().in_out_cubic()),
                hero_title
                    .y
                    .from_to(120.0, 235.0, beat.dur(2.2).s().out_cubic()),
            ],
        ));
        a.run(beat.on_all(
            2.5,
            vec![
                prism.opacity.snap(0.0),
                hero_title.opacity.snap(0.0),
                glow.opacity.snap(0.0),
            ],
        ));
        a.run(flash);
        a.run(beat.on(7.5, portal_dive));
        a.run(setup);
        a.run(beat.on(10.45, specs.scroll(beat.dur(3.0), Ease::InOutCubic, true)));
        a.run(beat.on_all(
            13.5,
            vec![
                glow.ignite(beat.dur(0.75).s()),
                refract_bg.opacity.to(0.62, 0.2.s()),
                prism.y.snap(0.0),
                prism.z.snap(40.0),
                prism.reveal(LiquidGlassRevealOptions {
                    duration: Some(beat.dur(1.2)),
                    from_rot_y: -28.0,
                    from_rot_x: 14.0,
                    from_z: -80.0,
                    ..Default::default()
                }),
                prism
                    .rot_y
                    .from_to(-26.0, 22.0, beat.dur(4.0).s().in_out_cubic()),
                prism
                    .rot_x
                    .from_to(12.0, -8.0, beat.dur(4.0).s().in_out_cubic()),
                cam.fly_to(
                    CameraPose::new().pos(0.0, 0.0, 780.0).look_at(&prism_node),
                    beat.dur(3.8).s().in_out_cubic(),
                ),
            ],
        ));
        a.run(beat.on_all(
            17.5,
            vec![
                refract_bg
                    .opacity
                    .to(0.18, beat.dur(1.6).s().out_cubic()),
                prism.flip_to(
                    LiquidGlassFlipTarget {
                        width: Some(1020.0),
                        height: Some(440.0),
                        depth: Some(56.0),
                        rot_y: Some(6.0),
                        rot_x: Some(3.0),
                        turns: Some(1.0),
                        kicker: Some("60 LINES OF RUST · OPEN SOURCE".into()),
                        title: Some("motion.bebou.app".into()),
                        subtitle: Some("Runs live on Metal via wgpu. Exports MP4 in seconds.".into()),
                        pills: Some(vec![
                            "3D Liquid Glass".into(),
                            "0 KB <video>".into(),
                            "MIT".into(),
                        ]),
                        accent: Some(Color::from_hex("#FFD23F")),
                        ..Default::default()
                    },
                    beat.dur(3.0).s().gentle(),
                ),
                cam.fly_to(
                    CameraPose::new().pos(0.0, 0.0, 980.0).look_at(&prism_node),
                    beat.dur(2.8).s().gentle(),
                ),
            ],
        ));
        a.run(beat.on_all(
            20.5,
            vec![
                prism.rot_y.to(354.0, beat.dur(5.5).s().in_out_cubic()),
                prism.rot_x.to(-3.0, beat.dur(5.5).s().in_out_cubic()),
            ],
        ));
        a.run(beat.on(26.0, glow.intensity.to(1.0, 0.01.s())));
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("showcase-dont-blink", scene)
}
