//! Port of `examples/showcase-gothic-castle.ts` (12.0s).
//!
//! Exercises: `PixelLook` (240p SNES palette + Sony PVM CRT curvature/scanlines/mask/bloom),
//! 4-plane 3D parallax custom `Canvas2D` gothic silhouettes, `AmbientVfx` (`Fire` & `Embers`),
//! and built-in `pixel_font` RPG HUD (`draw_pixel_bitmap_text`).

use std::f32::consts::TAU;

use bebou_motion::prelude::*;

fn quad_curve_points(
    p0: (f32, f32),
    p1: (f32, f32),
    p2: (f32, f32),
    steps: usize,
    out: &mut Vec<(f32, f32)>,
) {
    for i in 1..=steps {
        let u = i as f32 / steps as f32;
        let inv = 1.0 - u;
        let x = inv * inv * p0.0 + 2.0 * inv * u * p1.0 + u * u * p2.0;
        let y = inv * inv * p0.1 + 2.0 * inv * u * p1.1 + u * u * p2.1;
        out.push((x, y));
    }
}

fn fill_ellipse(canvas: &mut Canvas2D, cx: f32, cy: f32, rx: f32, ry: f32, color: Color) {
    const SEG: usize = 32;
    let mut pts = Vec::with_capacity(SEG);
    for i in 0..SEG {
        let a = i as f32 * TAU / SEG as f32;
        pts.push((cx + a.cos() * rx, cy + a.sin() * ry));
    }
    canvas.fill_polygon(&pts, color);
}

pub fn scene(s: &mut Stage) {
    s.background.set_initial(Color::from_hex("#0B0718"));
    s.look = Some(
        PixelLook::new()
            .virtual_height(240)
            .palette(PixelPalette::Snes)
            .outline(0.45)
            .dither(0.35)
            .crt(CrtOptions {
                enabled: true,
                scanlines: 0.52,
                mask: 0.34,
                curvature: 0.08,
                bloom: 0.30,
            })
            .into(),
    );

    let world = Group3D::group().id("gothic-world");

    // Plane 1 (z = -880): Deep crimson-indigo sky, glowing blood moon, jagged spires, drifting mist
    let sky_plane = Node3D::custom(3200.0, 1500.0, |canvas, t| {
        let w = canvas.width();
        let h = canvas.height();
        canvas.clear(Color::TRANSPARENT);

        canvas.fill_linear_gradient_rect(
            0.0,
            0.0,
            w,
            h,
            0.0,
            0.0,
            0.0,
            0.0,
            h,
            &[
                (0.0, Color::from_hex("#090514")),
                (0.45, Color::from_hex("#1D0E2E")),
                (0.75, Color::from_hex("#4A1228")),
                (1.0, Color::from_hex("#1A0B1B")),
            ],
        );

        let moon_x = w * 0.56;
        let moon_y = h * 0.31;
        let moon_r = 235.0;
        canvas.fill_radial_gradient_circle(
            moon_x,
            moon_y,
            moon_r * 2.1,
            &[
                (0.31, Color::rgba(220, 38, 64, 0.55)),
                (0.65, Color::rgba(136, 19, 55, 0.22)),
                (1.0, Color::rgba(0, 0, 0, 0.0)),
            ],
        );
        canvas.fill_radial_gradient_circle(
            moon_x,
            moon_y,
            moon_r,
            &[
                (0.0, Color::from_hex("#FECDD3")),
                (0.35, Color::from_hex("#F43F5E")),
                (0.82, Color::from_hex("#9F1239")),
                (1.0, Color::from_hex("#4C0519")),
            ],
        );

        let ridge = [
            (0.0, h),
            (0.0, h * 0.72),
            (w * 0.14, h * 0.58),
            (w * 0.26, h * 0.66),
            (w * 0.38, h * 0.50),
            (w * 0.52, h * 0.58),
            (w * 0.68, h * 0.46),
            (w * 0.84, h * 0.61),
            (w, h * 0.54),
            (w, h),
        ];
        canvas.fill_polygon(&ridge, Color::from_hex("#0D0817"));

        let towers: [(f32, f32, f32, f32); 5] = [
            (w * 0.34, h * 0.56, 86.0, 290.0),
            (w * 0.41, h * 0.51, 120.0, 380.0),
            (w * 0.49, h * 0.44, 150.0, 480.0),
            (w * 0.58, h * 0.49, 110.0, 390.0),
            (w * 0.66, h * 0.55, 92.0, 310.0),
        ];
        for (tx, ty, tw, th) in towers {
            canvas.fill_rect(tx - tw * 0.5, ty, tw, th, Color::from_hex("#090612"));
            canvas.fill_polygon(
                &[
                    (tx - tw * 0.58, ty),
                    (tx, ty - tw * 1.45),
                    (tx + tw * 0.58, ty),
                ],
                Color::from_hex("#090612"),
            );
            for row_idx in 0..3 {
                let wy = ty + 38.0 + row_idx as f32 * 48.0;
                canvas.fill_rect(tx - 16.0, wy, 8.0, 22.0, Color::from_hex("#F59E0B"));
                canvas.fill_rect(tx + 8.0, wy, 8.0, 22.0, Color::from_hex("#F59E0B"));
            }
        }

        // Drifting nocturnal mist bands
        for m in 0..4 {
            let mf = m as f32;
            let drift = ((t as f32 * (28.0 + mf * 14.0) + mf * 520.0).rem_euclid(w + 700.0)) - 350.0;
            let my = h * (0.64 + mf * 0.08);
            fill_ellipse(
                canvas,
                drift,
                my,
                460.0,
                42.0 + mf * 10.0,
                Color::rgba(190, 140, 210, 0.08 + mf * 0.025),
            );
        }
    })
    .id("plane-sky-castle")
    .pos(0.0, 40.0, -880.0)
    .cast_shadow(false)
    .dpr(1.0);

    // Plane 2 (z = -420): Stone cathedral gothic arches, stained-glass lancets, swooping bats
    let cathedral_plane = Node3D::custom(2600.0, 1120.0, |canvas, t| {
        let w = canvas.width();
        let h = canvas.height();
        canvas.clear(Color::TRANSPARENT);

        let arch_count = 7usize;
        let spacing = w / arch_count as f32;
        for i in 0..arch_count {
            let cx = (i as f32 + 0.5) * spacing;
            let pillar_w = 74.0;
            let top_y = h * 0.14;
            let arch_base_y = h * 0.36;

            canvas.fill_rect(
                cx - spacing * 0.5,
                top_y,
                pillar_w,
                h - top_y,
                Color::from_hex("#1B1429"),
            );
            canvas.fill_rect(
                cx - spacing * 0.5 + 8.0,
                top_y,
                12.0,
                h - top_y,
                Color::from_hex("#2B2140"),
            );

            let mut arch = vec![
                (cx - spacing * 0.5, top_y),
                (cx + spacing * 0.5, top_y),
                (cx + spacing * 0.5, arch_base_y),
            ];
            quad_curve_points(
                (cx + spacing * 0.5, arch_base_y),
                (cx + spacing * 0.22, top_y + 60.0),
                (cx, top_y + 26.0),
                10,
                &mut arch,
            );
            quad_curve_points(
                (cx, top_y + 26.0),
                (cx - spacing * 0.22, top_y + 60.0),
                (cx - spacing * 0.5, arch_base_y),
                10,
                &mut arch,
            );
            canvas.fill_polygon(&arch, Color::from_hex("#191326"));

            let win_w = 72.0;
            let win_h = 260.0;
            let win_y = h * 0.32;
            let glass = if i % 2 == 0 {
                Color::rgba(225, 29, 72, 0.55)
            } else {
                Color::rgba(245, 158, 11, 0.52)
            };
            let mut lancet = vec![
                (cx - win_w * 0.5, win_y + win_h),
                (cx - win_w * 0.5, win_y + 55.0),
            ];
            quad_curve_points(
                (cx - win_w * 0.5, win_y + 55.0),
                (cx - win_w * 0.45, win_y + 12.0),
                (cx, win_y),
                8,
                &mut lancet,
            );
            quad_curve_points(
                (cx, win_y),
                (cx + win_w * 0.45, win_y + 12.0),
                (cx + win_w * 0.5, win_y + 55.0),
                8,
                &mut lancet,
            );
            lancet.push((cx + win_w * 0.5, win_y + win_h));
            canvas.fill_polygon(&lancet, glass);

            let lead = Color::from_hex("#0E0A17");
            canvas.draw_line(cx, win_y + 6.0, cx, win_y + win_h, 4.0, lead);
            canvas.draw_line(cx - win_w * 0.5, win_y + 110.0, cx + win_w * 0.5, win_y + 110.0, 4.0, lead);
            canvas.draw_line(cx - win_w * 0.5, win_y + 185.0, cx + win_w * 0.5, win_y + 185.0, 4.0, lead);
        }

        // Swooping animated gothic bats
        let tf = t as f32;
        for b in 0..9 {
            let bf = b as f32;
            let speed = 135.0 + (b % 3) as f32 * 45.0;
            let bx = (w - (tf * speed + bf * 310.0).rem_euclid(w + 200.0)) + 100.0;
            let by = h * (0.2 + (b % 4) as f32 * 0.09) + (tf * 4.2 + bf * 1.4).sin() * 26.0;
            let wing_y = (tf * 14.0 + bf * 2.1).sin() * 16.0;
            let mut bat = vec![(bx, by)];
            quad_curve_points(
                (bx, by),
                (bx - 16.0, by - 14.0 + wing_y),
                (bx - 30.0, by + wing_y * 0.8),
                5,
                &mut bat,
            );
            bat.push((bx - 12.0, by + 6.0));
            bat.push((bx, by + 10.0));
            bat.push((bx + 12.0, by + 6.0));
            bat.push((bx + 30.0, by + wing_y * 0.8));
            quad_curve_points(
                (bx + 30.0, by + wing_y * 0.8),
                (bx + 16.0, by - 14.0 + wing_y),
                (bx, by),
                5,
                &mut bat,
            );
            canvas.fill_polygon(&bat, Color::from_hex("#090612"));
        }
    })
    .id("plane-cathedral-arches")
    .pos(0.0, 10.0, -420.0)
    .cast_shadow(false)
    .dpr(1.0);

    // Plane 3 (z = 0): Cobblestone bridge + animated cloaked hunter + glowing whip arc
    let bridge_plane = Node3D::custom(2400.0, 620.0, |canvas, t| {
        let w = canvas.width();
        let h = canvas.height();
        let tf = t as f32;
        canvas.clear(Color::TRANSPARENT);

        let deck_y = h * 0.58;
        canvas.fill_rect(0.0, deck_y - 38.0, w, 38.0, Color::from_hex("#272038"));
        let mut x = 0.0;
        while x < w {
            canvas.fill_rect(x + 8.0, deck_y - 62.0, 54.0, 24.0, Color::from_hex("#382E50"));
            canvas.fill_rect(x + 62.0, deck_y - 38.0, 6.0, 38.0, Color::from_hex("#1A1426"));
            x += 96.0;
        }

        canvas.fill_rect(0.0, deck_y, w, h - deck_y, Color::from_hex("#1E182B"));
        for row_idx in 0..5 {
            let ry = deck_y + 6.0 + row_idx as f32 * 46.0;
            let offset = (row_idx % 2) as f32 * 44.0;
            let mut bx = -44.0;
            while bx < w + 88.0 {
                let col_idx = (bx / 88.0).floor() as i32;
                let stone = if (col_idx + row_idx).rem_euclid(3) == 0 {
                    Color::from_hex("#322947")
                } else {
                    Color::from_hex("#261F38")
                };
                canvas.fill_rect(bx + offset + 3.0, ry, 80.0, 38.0, stone);
                bx += 88.0;
            }
        }

        // Cloaked medieval hunter striding across the bridge
        let hunter_x = w * 0.32 + tf * 52.0;
        let stride = (tf * 7.5).sin();
        let bob = (tf * 7.5).cos().abs() * 6.0;
        let hy = deck_y - 12.0 - bob;
        let cape_wave = (tf * 9.5).sin() * 18.0;

        let mut lining = vec![(hunter_x - 8.0, hy - 96.0)];
        quad_curve_points(
            (hunter_x - 8.0, hy - 96.0),
            (hunter_x - 52.0, hy - 58.0 + cape_wave * 0.5),
            (hunter_x - 78.0, hy - 8.0 + cape_wave),
            8,
            &mut lining,
        );
        lining.push((hunter_x - 24.0, hy - 14.0));
        canvas.fill_polygon(&lining, Color::from_hex("#881337"));

        let mut cape = vec![(hunter_x - 4.0, hy - 104.0)];
        quad_curve_points(
            (hunter_x - 4.0, hy - 104.0),
            (hunter_x - 46.0, hy - 66.0 + cape_wave * 0.4),
            (hunter_x - 66.0, hy - 16.0 + cape_wave * 0.8),
            8,
            &mut cape,
        );
        cape.push((hunter_x - 10.0, hy - 22.0));
        canvas.fill_polygon(&cape, Color::from_hex("#110C1C"));

        let leg = Color::from_hex("#0F0A18");
        canvas.draw_line(
            hunter_x - 2.0,
            hy - 42.0,
            hunter_x - 14.0 + stride * 18.0,
            hy + 2.0,
            11.0,
            leg,
        );
        canvas.draw_line(
            hunter_x + 4.0,
            hy - 42.0,
            hunter_x + 12.0 - stride * 18.0,
            hy + 2.0,
            11.0,
            leg,
        );
        canvas.fill_rect(hunter_x - 16.0, hy - 98.0, 32.0, 58.0, Color::from_hex("#1F1930"));
        canvas.fill_rect(hunter_x - 16.0, hy - 58.0, 32.0, 8.0, Color::from_hex("#D97706"));
        canvas.fill_circle(hunter_x + 2.0, hy - 114.0, 17.0, Color::from_hex("#0E0A17"));

        // Glowing holy whip arc
        let whip_phase = (tf * 0.65).rem_euclid(1.0);
        let whip_swing = (whip_phase * std::f32::consts::PI).sin();
        let mut whip = vec![(hunter_x + 16.0, hy - 78.0)];
        quad_curve_points(
            (hunter_x + 16.0, hy - 78.0),
            (hunter_x + 86.0, hy - 124.0 - whip_swing * 48.0),
            (hunter_x + 158.0, hy - 62.0 + (tf * 8.0).cos() * 16.0),
            12,
            &mut whip,
        );
        canvas.draw_polyline(&whip, 4.5, Color::from_hex("#FEF08A"), false, false);
    })
    .id("plane-cobblestone-bridge")
    .pos(0.0, -140.0, 0.0)
    .cast_shadow(false)
    .dpr(1.0);

    // Wall-sconce iron brackets + AmbientVfx Fire & Embers emitters
    let torch_sconce = |id: &str, x: f64| -> Node3D {
        Node3D::custom(120.0, 180.0, |canvas, _t| {
            let cx = canvas.width() * 0.5;
            let base_y = canvas.height() * 0.56;
            canvas.fill_rect(cx - 10.0, base_y, 20.0, 56.0, Color::from_hex("#1C1629"));
            canvas.fill_polygon(
                &[
                    (cx - 22.0, base_y - 8.0),
                    (cx + 22.0, base_y - 8.0),
                    (cx + 12.0, base_y + 12.0),
                    (cx - 12.0, base_y + 12.0),
                ],
                Color::from_hex("#3B3054"),
            );
        })
        .id(id)
        .pos(x, -92.0, 8.0)
        .cast_shadow(false)
        .dpr(1.0)
    };

    let left_fire = AmbientVfx::new(AmbientVfxPreset::Fire)
        .id("fire-left")
        .count(28)
        .spread(34.0, 14.0)
        .particle_size(14.0)
        .speed(115.0)
        .seed(2.0)
        .size(220.0, 260.0)
        .pos(-240.0, -40.0, 12.0)
        .bloom_boost(0.95)
        .dpr(1.0);
    let right_fire = AmbientVfx::new(AmbientVfxPreset::Fire)
        .id("fire-right")
        .count(28)
        .spread(34.0, 14.0)
        .particle_size(14.0)
        .speed(115.0)
        .seed(9.0)
        .size(220.0, 260.0)
        .pos(290.0, -40.0, 12.0)
        .bloom_boost(0.95)
        .dpr(1.0);
    let embers = AmbientVfx::new(AmbientVfxPreset::Embers)
        .id("castle-embers")
        .count(52)
        .spread(1400.0, 520.0)
        .wind_x(48.0)
        .particle_size(4.2)
        .seed(17.0)
        .size(1600.0, 900.0)
        .pos(0.0, 0.0, 40.0)
        .bloom_boost(0.75)
        .dpr(1.0);

    // Plane 4 (z = +180): Foreground wrought-iron gate pillars sliding past in 3D parallax
    let foreground_gates = Node3D::custom(2200.0, 980.0, |canvas, _t| {
        let w = canvas.width();
        let h = canvas.height();
        canvas.clear(Color::TRANSPARENT);
        let iron = Color::from_hex("#080510");
        for gx in [w * 0.14, w * 0.52, w * 0.86] {
            canvas.fill_rect(gx - 28.0, h * 0.12, 56.0, h * 0.88, iron);
            canvas.fill_polygon(
                &[
                    (gx - 38.0, h * 0.16),
                    (gx, h * 0.04),
                    (gx + 38.0, h * 0.16),
                ],
                iron,
            );
            for offset in [-64.0_f32, 64.0] {
                canvas.fill_rect(gx + offset - 6.0, h * 0.32, 12.0, h * 0.68, iron);
                canvas.fill_polygon(
                    &[
                        (gx + offset - 12.0, h * 0.34),
                        (gx + offset, h * 0.25),
                        (gx + offset + 12.0, h * 0.34),
                    ],
                    iron,
                );
            }
        }
    })
    .id("plane-foreground-gates")
    .pos(0.0, -20.0, 180.0)
    .cast_shadow(false)
    .dpr(1.0);

    // Crisp SNES arcade RPG pixel_font HUD overlay
    let hud = Node3D::custom(1280.0, 140.0, |canvas, t| {
        let w = canvas.width();
        canvas.clear(Color::TRANSPARENT);
        let score = (12800.0 + t * 140.0).round() as u32;
        draw_pixel_bitmap_text(
            canvas,
            "STAGE 1-1  CASTLE KEEP",
            48.0,
            34.0,
            28.0,
            Color::from_hex("#FEF08A"),
            TextAlign::Left,
            TextBaseline::Top,
            0.0,
        );
        draw_pixel_bitmap_text(
            canvas,
            &format!("SCORE {score:06}"),
            w - 48.0,
            34.0,
            28.0,
            Color::from_hex("#F8FAFC"),
            TextAlign::Right,
            TextBaseline::Top,
            0.0,
        );
        // HP bar
        draw_pixel_bitmap_text(
            canvas,
            "HP",
            48.0,
            78.0,
            24.0,
            Color::from_hex("#F43F5E"),
            TextAlign::Left,
            TextBaseline::Top,
            0.0,
        );
        canvas.fill_rect(108.0, 78.0, 224.0, 24.0, Color::from_hex("#090612"));
        canvas.stroke_rect(108.0, 78.0, 224.0, 24.0, 3.0, Color::from_hex("#F8FAFC"));
        for seg in 0..10 {
            let sx = 114.0 + seg as f32 * 21.4;
            let fill = if seg < 8 {
                Color::from_hex("#E11D48")
            } else {
                Color::from_hex("#3B1626")
            };
            canvas.fill_rect(sx, 83.0, 17.0, 14.0, fill);
        }
    })
    .id("pixel-hud")
    .pos(0.0, 270.0, 260.0)
    .cast_shadow(false)
    .render_order(60)
    .dpr(1.0);

    world.add(&sky_plane);
    world.add(&cathedral_plane);
    world.add(&bridge_plane);
    world.add(&torch_sconce("torch-left", -240.0));
    world.add(&torch_sconce("torch-right", 290.0));
    world.add(&left_fire.into_node());
    world.add(&right_fire.into_node());
    world.add(&embers.into_node());
    world.add(&foreground_gates);
    s.add(world);
    s.add(hud);

    s.camera.position.set_initial(Vec3::new(-360.0, -10.0, 760.0));
    s.camera.target.set_initial(Vec3::new(-240.0, -18.0, -160.0));

    let cam = s.camera.clone();
    s.act(|a| {
        a.chain(|c| {
            c.run(cam.fly_to(
                CameraPose::new()
                    .pos(40.0, 12.0, 680.0)
                    .look_at(Vec3::new(20.0, -12.0, -220.0)),
                6.0.s().in_out_sine(),
            ));
            c.run(cam.fly_to(
                CameraPose::new()
                    .pos(390.0, -4.0, 740.0)
                    .look_at(Vec3::new(260.0, -24.0, -180.0)),
                6.0.s().in_out_sine(),
            ));
        });
    });
}

fn main() -> anyhow::Result<()> {
    bebou_motion::run_scene("showcase-gothic-castle", scene)
}
