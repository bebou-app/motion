//! Port of `examples/showcase-audio-orb.ts` (10.0s).
//!
//! Exercises: `AudioOrb3D` (spherical-harmonic ribbons + golden-angle bokeh pearls +
//! real FFT or deterministic 124 BPM synthetic pulse), synchronized 32-bar spectrum display,
//! `SpatialGlassLook` HDR optics (animated `anamorphic_streak` + `bloom_intensity`),
//! and `StudioFloorOptions`.

use bebou_motion::prelude::*;

pub fn scene(s: &mut Stage) {
    s.background.set_initial(Color::from_hex("#05060C"));
    let look = SpatialGlassLook::new()
        .bloom(0.65, 0.88, 1.0)
        .edge_chromatic(0.22)
        .anamorphic_streak(0.35)
        .rim_specular(0.72);
    s.look = Some(look.clone().into());
    s.floor = Some(StudioFloorOptions {
        y: -320.0,
        grid_spacing: 120.0,
        fade_radius: 2200.0,
        shadow_opacity: 0.36,
        color: Some(Color::from_hex("#05060C")),
        grid_color: Some(Color::rgba(99, 102, 241, 0.16)),
    });

    let rig = Group3D::group().id("audio-orb-rig");

    let orb = AudioOrb3D::new()
        .id("hero-audio-orb")
        .pos(0.0, 28.0, 0.0)
        .radius(175.0)
        .ribbons(32)
        .pearls(56)
        .reactivity(1.05)
        .bloom_boost(0.9)
        .palette(["#38BDF8", "#6366F1", "#A855F7", "#F472B6", "#FFD23F"])
        .bind_soundtrack(s);

    // Synchronized 32-bar mirrored frequency spectrum display driven by `orb.sample_bands(t)`
    let orb_ref = orb.clone();
    let spectrum_bar = Node3D::custom(560.0, 84.0, move |canvas, t| {
        let w = canvas.width();
        let h = canvas.height();
        canvas.clear(Color::TRANSPARENT);

        let bands = orb_ref.sample_bands(t);
        let bars = 32usize;
        let pad_x = 20.0;
        let gap = 6.0;
        let usable_w = w - pad_x * 2.0;
        let bar_w = ((usable_w - gap * (bars - 1) as f32) / bars as f32).max(4.0);
        let baseline_y = h - 14.0;
        let max_bar_h = h - 28.0;

        for i in 0..bars {
            let u = i as f32 / (bars - 1) as f32;
            let dist = (u - 0.5).abs() * 2.0;
            let band_mix = if dist < 0.35 {
                bands.bass
            } else if dist < 0.72 {
                bands.mid
            } else {
                bands.high
            };
            let harmonic = 0.68 + 0.32 * (t as f32 * 6.5 + i as f32 * 0.75).sin();
            let level = (band_mix * harmonic * (1.08 - dist * 0.35)).clamp(0.08, 1.0);
            let bar_h = max_bar_h * level;
            let bx = pad_x + i as f32 * (bar_w + gap);
            let by = baseline_y - bar_h;
            let r = (bar_w * 0.5).min(4.0);

            canvas.fill_linear_gradient_rect(
                bx,
                by,
                bar_w,
                bar_h,
                r,
                bx,
                baseline_y,
                bx,
                by,
                &[
                    (0.0, Color::rgba(56, 189, 248, 0.38)),
                    (0.55, Color::rgba(168, 85, 247, 0.85)),
                    (1.0, Color::rgba(255, 210, 63, 0.96)),
                ],
            );
        }
    })
    .id("audio-spectrum-bar")
    .pos(0.0, -236.0, 36.0)
    .bloom_boost(0.45)
    .cast_shadow(false)
    .dpr(2.0);

    rig.add(&orb.clone().into_node());
    rig.add(&spectrum_bar);
    s.add(rig);

    s.camera.position.set_initial(Vec3::new(0.0, 20.0, 920.0));
    s.camera.target.set_initial(Vec3::ZERO);

    let orb_node: Node3D = orb.clone().into_node();
    let cam = s.camera.clone();
    s.act(|a| {
        a.chain(|c| {
            // Act 1 (0.0s - 2.6s): Hero dive-in & initial bloom swell
            c.all(|g| {
                g.run(cam.fly_to(
                    CameraPose::new().pos(-160.0, 42.0, 720.0).look_at(&orb_node),
                    2.6.s().out_cubic(),
                ));
                g.run(orb.energy.from_to(0.65, 1.15, 2.4.s().out_cubic()));
            });
            // Act 2 (2.6s - 6.2s): Sweeping low-angle cinema orbit around the orb
            c.all(|g| {
                g.run(cam.fly_to(
                    CameraPose::new().pos(210.0, -34.0, 650.0).look_at(&orb_node),
                    3.6.s().in_out_cubic(),
                ));
                g.run(orb.spin_speed.to(0.85, 2.2.s().in_out_sine()));
                g.run(orb.energy.to(1.35, 1.8.s().in_out_sine()));
            });
            // Act 3 (6.2s - 10.0s): Wide grand pullback & smooth settle
            c.all(|g| {
                g.run(cam.fly_to(
                    CameraPose::new()
                        .pos(0.0, 18.0, 810.0)
                        .look_at(Vec3::new(0.0, -10.0, 0.0)),
                    3.8.s().in_out_cubic(),
                ));
                g.run(orb.spin_speed.to(0.45, 3.2.s().out_cubic()));
                g.run(orb.energy.to(1.0, 3.2.s().out_cubic()));
            });
        });

        a.at(4.8, |g| {
            g.run(look.anamorphic_streak.to(0.55, 0.9.s().out_cubic()));
            g.run(look.bloom_intensity.to(0.82, 0.9.s().out_cubic()));
        });
        a.at(6.4, |g| {
            g.run(look.anamorphic_streak.to(0.35, 2.2.s().in_out_cubic()));
            g.run(look.bloom_intensity.to(0.65, 2.2.s().in_out_cubic()));
        });
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("showcase-audio-orb", scene)
}
